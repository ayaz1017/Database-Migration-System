import pytest
from unittest.mock import Mock, call
from backend.execution.transaction_manager import TransactionManager
from backend.execution.mysql_execution_engine import MySQLExecutionEngine


def test_transaction_manager_verify_columns_match():
    mock_conn = Mock(spec=["cursor", "commit"])
    mock_cursor = Mock()
    mock_conn.cursor.return_value = mock_cursor

    # Target table has 'order_id', 'customer_id', 'user_id'
    mock_cursor.fetchall.return_value = [("order_id",), ("customer_id",), ("user_id",)]

    tm = TransactionManager(mock_conn, "mysql", ["orders"])
    is_valid = tm.verify_table_columns("orders", ["order_id", "customer_id", "user_id"])

    assert is_valid is True
    # No ALTER TABLE needed
    for c in mock_cursor.execute.call_args_list:
        assert "ALTER TABLE" not in str(c)


def test_transaction_manager_auto_fix_missing_user_id():
    mock_conn = Mock(spec=["cursor", "commit"])
    mock_cursor = Mock()
    mock_conn.cursor.return_value = mock_cursor

    # Target table only has 'order_id' and 'customer_id' (missing 'user_id')
    mock_cursor.fetchall.return_value = [("order_id",), ("customer_id",)]

    tm = TransactionManager(mock_conn, "mysql", ["orders"])
    sample_row = {"order_id": 1, "customer_id": 10, "user_id": 42}
    is_valid = tm.verify_table_columns(
        "orders", ["order_id", "customer_id", "user_id"], auto_fix=True, sample_row=sample_row
    )

    assert is_valid is True
    # Verify ALTER TABLE was called to add user_id
    alter_calls = [str(c) for c in mock_cursor.execute.call_args_list if "ALTER TABLE" in str(c)]
    assert len(alter_calls) >= 1
    assert "user_id" in alter_calls[0]
    assert mock_conn.commit.called


def test_transaction_manager_missing_column_raises_without_autofix():
    mock_conn = Mock(spec=["cursor", "commit"])
    mock_cursor = Mock()
    mock_conn.cursor.return_value = mock_cursor

    # Target table missing 'user_id'
    mock_cursor.fetchall.return_value = [("order_id",), ("customer_id",)]

    tm = TransactionManager(mock_conn, "mysql", ["orders"])
    with pytest.raises(ValueError, match="column mismatch: missing columns"):
        tm.verify_table_columns("orders", ["order_id", "customer_id", "user_id"], auto_fix=False)


def test_mysql_execution_engine_reconcile_schema_alter_table():
    engine = MySQLExecutionEngine(
        host="localhost", port=3306, username="root", password="pw", database="test_db"
    )

    mock_conn = Mock()
    mock_cursor = Mock()
    mock_conn.cursor.return_value = mock_cursor

    # Existing columns: order_id, customer_id
    mock_cursor.fetchall.return_value = [("order_id",), ("customer_id",)]
    engine._connect = Mock(return_value=mock_conn)
    engine._get_write_conn = Mock(return_value=mock_conn)

    expected_cols = [
        {"name": "order_id", "type": "INT"},
        {"name": "customer_id", "type": "INT"},
        {"name": "user_id", "type": "INT"},
    ]

    added = engine.reconcile_table_schema("orders", expected_cols, drop_recreate=False)
    assert "user_id" in added
    alter_calls = [str(c) for c in mock_cursor.execute.call_args_list if "ALTER TABLE" in str(c)]
    assert len(alter_calls) == 1
    assert "user_id" in alter_calls[0]


def test_mysql_execution_engine_reconcile_schema_drop_recreate_in_bulk_snapshot():
    engine = MySQLExecutionEngine(
        host="localhost", port=3306, username="root", password="pw", database="test_db"
    )

    mock_conn = Mock()
    mock_cursor = Mock()
    mock_conn.cursor.return_value = mock_cursor

    # Existing columns: order_id, customer_id
    mock_cursor.fetchall.return_value = [("order_id",), ("customer_id",)]
    engine._connect = Mock(return_value=mock_conn)
    engine._get_write_conn = Mock(return_value=mock_conn)

    expected_cols = [
        {"name": "order_id", "type": "INT"},
        {"name": "customer_id", "type": "INT"},
        {"name": "user_id", "type": "INT"},
    ]
    ddl_stmt = "CREATE TABLE orders (order_id INT, customer_id INT, user_id INT);"

    added = engine.reconcile_table_schema("orders", expected_cols, ddl_stmt=ddl_stmt, drop_recreate=True)
    assert "user_id" in added

    executed = [str(c) for c in mock_cursor.execute.call_args_list]
    assert any("DROP TABLE IF EXISTS `orders`" in e for e in executed)
    assert any("CREATE TABLE orders" in e for e in executed)
