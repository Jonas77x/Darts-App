#!/usr/bin/env bash
# Tests the database rules (supabase/migrations) on a plain Postgres.
# Needs psql; connection via the usual PG* variables (PGHOST, PGUSER, PGPASSWORD ...).
set -euo pipefail
cd "$(dirname "$0")/.."
db="darts_rules_test"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $db" -c "create database $db"
psql -q -v ON_ERROR_STOP=1 -d "$db" -f supabase/tests/stub.sql
for f in supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$f"
  psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$f" # must be safe to run twice
done
psql -q -t -v ON_ERROR_STOP=1 -d "$db" -f supabase/tests/rules.sql 2>&1 | grep -v "^\s*$"
