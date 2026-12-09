import pytest
from unittest.mock import AsyncMock, patch
from backend.models import MigrationOptions
from backend.main import run_migration_pipeline, MigrationRequest, ConnectionConfig

@pytest.mark.asyncio
async def test_migration_pipeline_auto_restore_on_failure():
    opts = MigrationOptions(
        backup_before_migration=True,
        backup_after_migration=False,
        backup_source=True,
        auto_restore_on_failure=True,
        migrate_all_tables=True
    )
    req = MigrationRequest(
        source=ConnectionConfig(
            db_type="postgres",
            host="localhost",
            port=5432,
            database="test_src",
            username="postgres",
            password="pwd"
        ),
        target=ConnectionConfig(
            db_type="mysql",
            host="localhost",
            port=3306,
            database="test_tgt",
            username="root",
            password="invalid_pwd"
        ),
        mode="schema_and_data",
        options=opts
    )

    mock_backup_res = {
        "backup_id": "test-b-12345",
        "status": "completed",
        "path": "/data/backups/test.sql.gz",
        "size_bytes": 1048576,
        "duration_seconds": 1.2,
        "checksum": "abcdef1234567890abcdef1234567890"
    }

    mock_restore_res = {
        "restore_id": "test-r-98765",
        "status": "completed",
        "rows_restored": 500,
        "tables_restored": 5,
        "duration_seconds": 2.1
    }

    with patch("backend.agents.backup_agent.BackupAgent.create_backup", new_callable=AsyncMock) as mock_backup, \
         patch("backend.agents.restore_agent.RestoreAgent.restore_backup", new_callable=AsyncMock) as mock_restore, \
         patch("backend.main.test_connection_config", return_value=(False, "Connection to target failed")):
        
        mock_backup.return_value = mock_backup_res
        mock_restore.return_value = mock_restore_res

        res = await run_migration_pipeline(req, job_id="mig_test_auto_restore", org_id="test_org", user_id="test_user")

        assert res["status"] == "failed"
        assert "Connection to target failed" in res["error"]

        # Verify pre-migration backup was called
        mock_backup.assert_called_once()
        assert mock_backup.call_args[1]["backup_type"] == "pre_migration"
        assert mock_backup.call_args[1]["org_id"] == "test_org"

        # Verify auto-restore was called upon failure
        mock_restore.assert_called_once()
        assert mock_restore.call_args[1]["backup_id"] == "test-b-12345"
        assert mock_restore.call_args[1]["drop_existing"] is True
        assert mock_restore.call_args[1]["org_id"] == "test_org"


@pytest.mark.asyncio
async def test_migration_pipeline_auto_backup_pre_and_post_order():
    """Verify auto_backup runs pre_migration on source, then migration, then post_migration on target."""
    req = MigrationRequest(
        source=ConnectionConfig(
            db_type="mysql", host="localhost", port=3306, database="src_db", username="root", password="pwd"
        ),
        target=ConnectionConfig(
            db_type="mssql", host="localhost", port=1433, database="tgt_db", username="sa", password="pwd"
        ),
        mode="full",
        auto_backup=True,
        options=MigrationOptions(migrate_all_tables=True, migrate_data=False, migrate_views=False, migrate_procedures=False, migrate_triggers=False),
    )

    events = []

    async def fake_broadcast(msg, job_id=None):
        if isinstance(msg, dict) and msg.get("message"):
            events.append(msg["message"])

    call_log = []

    async def fake_create_backup(**kwargs):
        call_log.append((kwargs["backup_type"], kwargs["db_config"].db_type, kwargs["role"]))
        return {
            "backup_id": f"bid_{kwargs['backup_type']}",
            "status": "completed",
            "path": f"./data/backups/mig_order/{kwargs['backup_type']}.sql",
            "size_bytes": 1024,
            "duration_seconds": 0.1,
            "checksum": "a" * 64,
        }

    with patch("backend.agents.backup_agent.BackupAgent.create_backup", side_effect=fake_create_backup), \
         patch("backend.main.test_connection_config", return_value=(True, None)), \
         patch("backend.main.ensure_target_database_exists"), \
         patch("backend.main.DiscoveryService") as MockDisc, \
         patch("backend.main.SchemaAgent") as MockSchema, \
         patch("backend.main.ValidationAgent") as MockVal, \
         patch("backend.main.get_raw_conn"), \
         patch("backend.main.execute_ddl"), \
         patch("backend.main.broadcast_progress", side_effect=fake_broadcast):

        MockDisc.return_value.connect_and_discover.return_value = {"tables": []}
        MockDisc.return_value.list_migratable_objects.return_value = {"tables": [], "views": [], "procedures": [], "triggers": []}
        MockSchema.return_value.translate_schema = AsyncMock(return_value={"tables": [], "warnings": []})
        MockSchema.return_value.analyze_ddl = AsyncMock(return_value={"status": "skipped"})
        MockSchema.return_value.generate_ddl.return_value = {"ddl_statements": [], "translation_log": []}
        MockVal.return_value.validate_migration.return_value = {"validation_score": 100, "tables": []}

        res = await run_migration_pipeline(req, job_id="mig_order", org_id="org_1", user_id="user_1")

    assert res["status"] == "success"
    assert res["source_backup_id"] == "bid_pre_migration"
    assert res["post_backup_id"] == "bid_post_migration"
    assert call_log == [
        ("pre_migration", "mysql", "source"),
        ("post_migration", "mssql", "target"),
    ]
    assert any("Backing up source (mysql)..." in m for m in events)
    assert any("Backing up converted target (mssql)..." in m for m in events)


@pytest.mark.asyncio
async def test_migration_pipeline_safety_gate_aborts_on_pre_backup_failure():
    """Safety gate: failed pre-migration backup must abort migration immediately before touching target."""
    req = MigrationRequest(
        source=ConnectionConfig(
            db_type="mysql", host="localhost", port=3306, database="src_db", username="root", password="pwd"
        ),
        target=ConnectionConfig(
            db_type="postgres", host="localhost", port=5432, database="tgt_db", username="postgres", password="pwd"
        ),
        mode="full",
        auto_backup=True,
    )

    with patch("backend.agents.backup_agent.BackupAgent.create_backup", side_effect=RuntimeError("Source dump permission denied")), \
         patch("backend.main.test_connection_config") as mock_conn_check, \
         patch("backend.main.DiscoveryService") as mock_disc:
        res = await run_migration_pipeline(req, job_id="mig_gate_fail", org_id="org_1", user_id="user_1")

    assert res["status"] == "failed"
    assert "Pre-migration backup failed" in res["error"]
    assert "Source dump permission denied" in res["error"]
    mock_conn_check.assert_not_called()
    mock_disc.assert_not_called()
