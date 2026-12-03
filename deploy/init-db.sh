#!/bin/sh
# Runs once when the Postgres volume is first created: the restricted role the app uses for user data.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -c "CREATE ROLE aide_app LOGIN PASSWORD '${AIDE_APP_PASSWORD}';"
