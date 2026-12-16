//! One transaction for a batch of SQL statements on tauri-plugin-sql's database (D11).
//!
//! The plugin's `execute` command runs each call on whichever pooled connection is free, so a
//! `BEGIN` sent from TypeScript and its `COMMIT` can land on different connections. This command
//! takes the plugin's pool for the database `Database.load` opened and runs the whole batch in an
//! sqlx transaction: all statements commit together, and a failing one rolls them all back.
//! It runs the same SQL the plugin's `sql:allow-execute` already lets the WebView send.

use serde::Deserialize;
use serde_json::Value as JsonValue;
use sqlx::{AssertSqlSafe, Pool, Sqlite};
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

/// One statement and its positional (`?`) parameters.
#[derive(Debug, Deserialize)]
pub struct Statement {
    sql: String,
    #[serde(default)]
    params: Vec<JsonValue>,
}

#[tauri::command]
pub async fn sql_execute_batch(
    db_instances: State<'_, DbInstances>,
    db: String,
    statements: Vec<Statement>,
) -> Result<(), String> {
    let instances = db_instances.0.read().await;
    // The plugin's `DbPool::sqlite()` accessor is commented out in 2.7, so match the variant.
    let Some(DbPool::Sqlite(pool)) = instances.get(&db) else {
        return Err(format!("database {db} is not loaded"));
    };
    execute_batch(pool, statements)
        .await
        .map_err(|e| e.to_string())
}

/// Runs `statements` in order in one transaction. Dropping an uncommitted sqlx transaction (the
/// early return on an error) rolls it back.
pub async fn execute_batch(
    pool: &Pool<Sqlite>,
    statements: Vec<Statement>,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    for statement in statements {
        // sqlx 0.9 wants a runtime string marked as reviewed: this is the SQL the WebView may already send.
        let mut query = sqlx::query(AssertSqlSafe(statement.sql));
        // Bound exactly as tauri-plugin-sql 2.7's `execute` binds them (wrapper.rs), so a row reads
        // back the same either way: booleans, arrays and objects go in as the JSON value itself.
        for value in statement.params {
            query = match value {
                JsonValue::Null => query.bind(None::<JsonValue>),
                JsonValue::String(s) => query.bind(s),
                JsonValue::Number(n) => query.bind(n.as_f64().unwrap_or_default()),
                other => query.bind(other),
            };
        }
        query.execute(&mut *tx).await?;
    }
    tx.commit().await
}

#[cfg(test)]
mod tests {
    use super::*;

    use serde_json::json;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use sqlx::Row;
    use tauri::async_runtime::block_on;

    fn statement(sql: &str, params: Vec<JsonValue>) -> Statement {
        Statement {
            sql: sql.to_string(),
            params,
        }
    }

    async fn count(pool: &Pool<Sqlite>, table: &str) -> i64 {
        sqlx::query(AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
            .fetch_one(pool)
            .await
            .unwrap()
            .get::<i64, _>(0)
    }

    /// A pool of several connections, as tauri-plugin-sql opens: a failing batch leaves nothing.
    #[test]
    fn a_failing_statement_rolls_back_the_whole_batch() {
        let dir = std::env::temp_dir().join(format!("flash-sql-batch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(4)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true),
                )
                .await
                .unwrap();
            sqlx::query("CREATE TABLE events (id TEXT PRIMARY KEY, seq INTEGER NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("CREATE TABLE kv (key TEXT PRIMARY KEY, value_json TEXT NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();

            let failing = vec![
                statement(
                    "INSERT INTO events (id, seq) VALUES (?, ?)",
                    vec![json!("e1"), json!(1)],
                ),
                // NOT NULL violation, like a meta write that fails.
                statement(
                    "INSERT INTO kv (key, value_json) VALUES (?, ?)",
                    vec![json!("m"), JsonValue::Null],
                ),
            ];
            assert!(execute_batch(&pool, failing).await.is_err());
            assert_eq!(count(&pool, "events").await, 0);
            assert_eq!(count(&pool, "kv").await, 0);

            let ok = vec![
                statement(
                    "INSERT INTO events (id, seq) VALUES (?, ?)",
                    vec![json!("e1"), json!(1)],
                ),
                statement(
                    "INSERT INTO kv (key, value_json) VALUES (?, ?)",
                    vec![json!("m"), json!("{}")],
                ),
            ];
            execute_batch(&pool, ok).await.unwrap();
            assert_eq!(count(&pool, "events").await, 1);
            let seq: i64 = sqlx::query("SELECT seq FROM events WHERE id = 'e1'")
                .fetch_one(&pool)
                .await
                .unwrap()
                .get(0);
            assert_eq!(seq, 1);
            assert_eq!(count(&pool, "kv").await, 1);

            // A boolean is stored as tauri-plugin-sql stores it: the JSON value.
            let flag = vec![statement(
                "INSERT INTO kv (key, value_json) VALUES (?, ?)",
                vec![json!("flag"), json!(true)],
            )];
            execute_batch(&pool, flag).await.unwrap();
            let mut plugin = sqlx::query("SELECT ?");
            plugin = plugin.bind(json!(true));
            let expected: String = plugin.fetch_one(&pool).await.unwrap().get(0);
            let stored: String = sqlx::query("SELECT value_json FROM kv WHERE key = 'flag'")
                .fetch_one(&pool)
                .await
                .unwrap()
                .get(0);
            assert_eq!(stored, expected);
            pool.close().await;
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A scratch database file in its own folder, removed on drop.
    struct TempDb {
        dir: std::path::PathBuf,
    }

    impl TempDb {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("flash-sql-batch-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDb { dir }
        }

        fn options(&self) -> SqliteConnectOptions {
            SqliteConnectOptions::new()
                .filename(self.dir.join("test.db"))
                .create_if_missing(true)
        }

        /// A pool of several connections, as tauri-plugin-sql opens.
        async fn pool(&self) -> Pool<Sqlite> {
            SqlitePoolOptions::new()
                .max_connections(4)
                .connect_with(self.options())
                .await
                .unwrap()
        }
    }

    impl Drop for TempDb {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    /// Runs one `INSERT INTO t (v) VALUES (?)` batch with `value` and returns `(typeof(v), v as TEXT)`.
    async fn store_one(
        pool: &Pool<Sqlite>,
        table: &str,
        value: JsonValue,
    ) -> (String, Option<String>) {
        sqlx::query(AssertSqlSafe(format!("CREATE TABLE {table} (v)")))
            .execute(pool)
            .await
            .unwrap();
        execute_batch(
            pool,
            vec![statement(
                &format!("INSERT INTO {table} (v) VALUES (?)"),
                vec![value],
            )],
        )
        .await
        .unwrap();
        let row = sqlx::query(AssertSqlSafe(format!(
            "SELECT typeof(v), CAST(v AS TEXT) FROM {table}"
        )))
        .fetch_one(pool)
        .await
        .unwrap();
        (row.get(0), row.get(1))
    }

    #[test]
    fn a_committed_batch_lands_every_statement_in_order() {
        let db = TempDb::new("commit");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query(
                "CREATE TABLE log (n INTEGER PRIMARY KEY AUTOINCREMENT, msg TEXT NOT NULL)",
            )
            .execute(&pool)
            .await
            .unwrap();
            let batch: Vec<Statement> = (0..25)
                .map(|i| {
                    statement(
                        "INSERT INTO log (msg) VALUES (?)",
                        vec![json!(format!("m{i}"))],
                    )
                })
                .collect();
            execute_batch(&pool, batch).await.unwrap();
            let rows = sqlx::query("SELECT msg FROM log ORDER BY n")
                .fetch_all(&pool)
                .await
                .unwrap();
            let msgs: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
            let expected: Vec<String> = (0..25).map(|i| format!("m{i}")).collect();
            assert_eq!(msgs, expected);
            pool.close().await;
        });
    }

    #[test]
    fn a_later_statement_sees_the_earlier_ones_in_the_same_transaction() {
        let db = TempDb::new("visible");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (a INTEGER, b INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            execute_batch(
                &pool,
                vec![
                    statement("INSERT INTO t (a) VALUES (?)", vec![json!(7)]),
                    statement("UPDATE t SET b = a * 2 WHERE a = ?", vec![json!(7)]),
                ],
            )
            .await
            .unwrap();
            let b: i64 = sqlx::query("SELECT b FROM t")
                .fetch_one(&pool)
                .await
                .unwrap()
                .get(0);
            assert_eq!(b, 14);
            pool.close().await;
        });
    }

    #[test]
    fn a_failure_in_the_last_statement_undoes_updates_and_deletes_too() {
        let db = TempDb::new("rollback-mixed");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO t VALUES ('keep', 1), ('drop', 2)")
                .execute(&pool)
                .await
                .unwrap();
            let batch = vec![
                statement("UPDATE t SET n = ? WHERE id = 'keep'", vec![json!(99)]),
                statement("DELETE FROM t WHERE id = ?", vec![json!("drop")]),
                statement("INSERT INTO t VALUES (?, ?)", vec![json!("keep"), json!(3)]), // PRIMARY KEY clash
            ];
            assert!(execute_batch(&pool, batch).await.is_err());
            let rows = sqlx::query("SELECT id, n FROM t ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
            let got: Vec<(String, i64)> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
            assert_eq!(got, vec![("drop".to_string(), 2), ("keep".to_string(), 1)]);
            pool.close().await;
        });
    }

    #[test]
    fn a_syntax_error_rolls_back_and_the_pool_stays_usable() {
        let db = TempDb::new("syntax");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (n INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            let bad = vec![
                statement("INSERT INTO t (n) VALUES (?)", vec![json!(1)]),
                statement("INSERT INTO nowhere (n) VALUES (?)", vec![json!(2)]),
            ];
            assert!(execute_batch(&pool, bad).await.is_err());
            assert_eq!(count(&pool, "t").await, 0);
            // The connection went back to the pool without an open transaction.
            let good = vec![statement("INSERT INTO t (n) VALUES (?)", vec![json!(3)])];
            execute_batch(&pool, good).await.unwrap();
            assert_eq!(count(&pool, "t").await, 1);
            pool.close().await;
        });
    }

    #[test]
    fn an_empty_batch_succeeds_and_changes_nothing() {
        let db = TempDb::new("empty");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (n INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            execute_batch(&pool, Vec::new()).await.unwrap();
            assert_eq!(count(&pool, "t").await, 0);
            pool.close().await;
        });
    }

    #[test]
    fn a_statement_without_params_runs_and_params_default_to_empty() {
        let statement: Statement =
            serde_json::from_str(r#"{"sql":"CREATE TABLE t (n INTEGER)"}"#).unwrap();
        assert!(statement.params.is_empty());
        let db = TempDb::new("noparams");
        block_on(async {
            let pool = db.pool().await;
            execute_batch(&pool, vec![statement]).await.unwrap();
            assert_eq!(count(&pool, "t").await, 0);
            pool.close().await;
        });
    }

    #[test]
    fn null_binds_as_sql_null() {
        let db = TempDb::new("null");
        block_on(async {
            let pool = db.pool().await;
            let (kind, text) = store_one(&pool, "t", JsonValue::Null).await;
            assert_eq!(kind, "null");
            assert_eq!(text, None);
            pool.close().await;
        });
    }

    #[test]
    fn a_boolean_is_stored_as_its_json_text() {
        let db = TempDb::new("bool");
        block_on(async {
            let pool = db.pool().await;
            let (kind, text) = store_one(&pool, "t_true", json!(true)).await;
            assert_eq!(kind, "text");
            assert_eq!(text.as_deref(), Some("true"));
            let (kind, text) = store_one(&pool, "t_false", json!(false)).await;
            assert_eq!(kind, "text");
            assert_eq!(text.as_deref(), Some("false"));
            pool.close().await;
        });
    }

    /// Numbers bind as f64, as tauri-plugin-sql does, so an INTEGER column turns a whole number
    /// back into an integer and an untyped column keeps a REAL.
    #[test]
    fn integers_round_trip_through_an_integer_column() {
        let db = TempDb::new("ints");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            // Values past i32, every one exactly representable as an f64 (i64::MIN stays a REAL in SQLite, so it is left out).
            let values: Vec<i64> = vec![
                0,
                -1,
                i64::from(i32::MAX),
                i64::from(i32::MAX) + 1,
                i64::from(i32::MIN),
                i64::from(i32::MIN) - 1,
                4_294_967_296,
                1_700_000_000_000,     // a millisecond timestamp
                9_007_199_254_740_992, // 2^53, the last exactly-counted f64 integer
                -9_007_199_254_740_992,
            ];
            let batch: Vec<Statement> = values
                .iter()
                .enumerate()
                .map(|(i, v)| {
                    statement(
                        "INSERT INTO t (id, n) VALUES (?, ?)",
                        vec![json!(i), json!(v)],
                    )
                })
                .collect();
            execute_batch(&pool, batch).await.unwrap();
            let rows = sqlx::query("SELECT n, typeof(n) FROM t ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
            let got: Vec<i64> = rows.iter().map(|r| r.get(0)).collect();
            assert_eq!(got, values);
            assert!(rows.iter().all(|r| r.get::<String, _>(1) == "integer"));
            pool.close().await;
        });
    }

    /// Near the i64 maximum the f64 binding is lossy. This pins what the code does today so a change
    /// to the binding is a deliberate one.
    #[test]
    fn an_integer_beyond_two_to_the_53_loses_precision_as_the_plugin_does() {
        let db = TempDb::new("bigint");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (n INTEGER)")
                .execute(&pool)
                .await
                .unwrap();
            // 2^53 + 1 has no f64: it binds as 2^53.
            execute_batch(
                &pool,
                vec![statement(
                    "INSERT INTO t (n) VALUES (?)",
                    vec![json!(9_007_199_254_740_993_i64)],
                )],
            )
            .await
            .unwrap();
            let n: i64 = sqlx::query("SELECT n FROM t")
                .fetch_one(&pool)
                .await
                .unwrap()
                .get(0);
            assert_eq!(n, 9_007_199_254_740_992);

            // i64::MAX rounds up to 2^63, which no i64 holds: SQLite keeps it as a REAL.
            sqlx::query("DELETE FROM t").execute(&pool).await.unwrap();
            execute_batch(
                &pool,
                vec![statement(
                    "INSERT INTO t (n) VALUES (?)",
                    vec![json!(i64::MAX)],
                )],
            )
            .await
            .unwrap();
            let row = sqlx::query("SELECT typeof(n), n FROM t")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(row.get::<String, _>(0), "real");
            assert_eq!(row.get::<f64, _>(1), 9_223_372_036_854_775_808.0);
            pool.close().await;
        });
    }

    #[test]
    fn floats_keep_their_fraction() {
        let db = TempDb::new("float");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, x REAL)")
                .execute(&pool)
                .await
                .unwrap();
            let values = [0.5_f64, -2.25, 1e-9, 1.7976931348623157e308, 123456.789];
            let batch: Vec<Statement> = values
                .iter()
                .enumerate()
                .map(|(i, v)| {
                    statement(
                        "INSERT INTO t (id, x) VALUES (?, ?)",
                        vec![json!(i), json!(v)],
                    )
                })
                .collect();
            execute_batch(&pool, batch).await.unwrap();
            let rows = sqlx::query("SELECT x FROM t ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
            let got: Vec<f64> = rows.iter().map(|r| r.get(0)).collect();
            assert_eq!(got, values);
            pool.close().await;
        });
    }

    #[test]
    fn cjk_and_emoji_text_round_trips_byte_for_byte() {
        let db = TempDb::new("text");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (id INTEGER PRIMARY KEY, s TEXT)")
                .execute(&pool)
                .await
                .unwrap();
            let values = [
                "日本語のテキスト",
                "한국어 텍스트",
                "漢字 汉字 한자",
                "👨‍👩‍👧‍👦 🇰🇷 😀",           // ZWJ sequence, flag, supplementary-plane emoji
                "e\u{301} vs \u{e9}", // combining mark kept distinct from the precomposed form
                "with 'quotes' and \"double\" and ; -- DROP TABLE t",
                "line\nbreak\ttab",
                "",
            ];
            let batch: Vec<Statement> = values
                .iter()
                .enumerate()
                .map(|(i, v)| {
                    statement(
                        "INSERT INTO t (id, s) VALUES (?, ?)",
                        vec![json!(i), json!(v)],
                    )
                })
                .collect();
            execute_batch(&pool, batch).await.unwrap();
            let rows = sqlx::query("SELECT s, length(CAST(s AS BLOB)) FROM t ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
            for (row, expected) in rows.iter().zip(values) {
                assert_eq!(row.get::<String, _>(0), expected);
                assert_eq!(row.get::<i64, _>(1), expected.len() as i64);
            }
            // The hostile-looking text was bound, not executed.
            assert_eq!(count(&pool, "t").await, values.len() as i64);
            pool.close().await;
        });
    }

    #[test]
    fn arrays_and_objects_are_stored_as_their_json_text() {
        let db = TempDb::new("json");
        block_on(async {
            let pool = db.pool().await;
            let nested = json!({"a": [1, 2, {"b": null}], "s": "漢字😀", "t": true});
            let (kind, text) = store_one(&pool, "t_obj", nested.clone()).await;
            assert_eq!(kind, "text");
            let parsed: JsonValue = serde_json::from_str(&text.unwrap()).unwrap();
            assert_eq!(parsed, nested);

            let array = json!([1, "two", null, [3]]);
            let (kind, text) = store_one(&pool, "t_arr", array.clone()).await;
            assert_eq!(kind, "text");
            let parsed: JsonValue = serde_json::from_str(&text.unwrap()).unwrap();
            assert_eq!(parsed, array);
            pool.close().await;
        });
    }

    #[test]
    fn a_missing_parameter_fails_the_batch() {
        let db = TempDb::new("missing-param");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (a INTEGER NOT NULL, b INTEGER NOT NULL)")
                .execute(&pool)
                .await
                .unwrap();
            let batch = vec![
                statement("INSERT INTO t VALUES (?, ?)", vec![json!(1), json!(2)]),
                // One value for two placeholders: the second binds NULL, so NOT NULL fails.
                statement("INSERT INTO t VALUES (?, ?)", vec![json!(3)]),
            ];
            assert!(execute_batch(&pool, batch).await.is_err());
            assert_eq!(count(&pool, "t").await, 0);
            pool.close().await;
        });
    }

    /// The connect options sqlx gives a pool (the plugin builds its pool the same way) wait for a
    /// lock instead of failing at once with SQLITE_BUSY.
    #[test]
    fn the_pool_has_a_five_second_busy_timeout() {
        let db = TempDb::new("busy-pragma");
        block_on(async {
            let pool = db.pool().await;
            let ms: i64 = sqlx::query("PRAGMA busy_timeout")
                .fetch_one(&pool)
                .await
                .unwrap()
                .get(0);
            assert_eq!(ms, 5000);
            pool.close().await;
        });
    }

    /// A batch that meets another connection's write lock waits for it (the busy timeout) and then
    /// commits, rather than failing with "database is locked".
    #[test]
    fn a_batch_waits_for_another_writer_and_then_commits() {
        let db = TempDb::new("busy-wait");
        block_on(async {
            let pool = db.pool().await;
            sqlx::query("CREATE TABLE t (n INTEGER)")
                .execute(&pool)
                .await
                .unwrap();

            let mut holder = pool.acquire().await.unwrap();
            sqlx::query("BEGIN IMMEDIATE")
                .execute(&mut *holder)
                .await
                .unwrap();

            let release = tauri::async_runtime::spawn(async move {
                tauri::async_runtime::spawn_blocking(|| {
                    std::thread::sleep(std::time::Duration::from_millis(300));
                })
                .await
                .unwrap();
                sqlx::query("COMMIT").execute(&mut *holder).await.unwrap();
            });

            let started = std::time::Instant::now();
            execute_batch(
                &pool,
                vec![statement("INSERT INTO t (n) VALUES (?)", vec![json!(1)])],
            )
            .await
            .unwrap();
            assert!(started.elapsed() >= std::time::Duration::from_millis(200));
            release.await.unwrap();
            assert_eq!(count(&pool, "t").await, 1);
            pool.close().await;
        });
    }
}
