-- Applied once per service database by ruple-db.sh; safe to run again.
-- Expects psql variables: database, migrator, runtime, track, migrator_password, runtime_password.
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';

SELECT format('CREATE ROLE %I NOLOGIN', :'track')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'track') \gexec
SELECT format('CREATE ROLE %I LOGIN', :'migrator')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'migrator') \gexec
SELECT format('CREATE ROLE %I LOGIN', :'runtime')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'runtime') \gexec

ALTER ROLE :"migrator" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3 PASSWORD :'migrator_password';
ALTER ROLE :"runtime" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 10 PASSWORD :'runtime_password';

SELECT format('CREATE DATABASE %I', :'database')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'database') \gexec

REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE :"database" TO :"migrator";
GRANT CONNECT ON DATABASE :"database" TO :"runtime", :"track";

\connect :"database"
REVOKE ALL ON SCHEMA public FROM PUBLIC;
-- Large objects sit outside the app schema and let a role own something that blocks its removal.
REVOKE EXECUTE ON FUNCTION lo_create(oid), lo_creat(integer), lo_from_bytea(oid, bytea) FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION :"migrator";
GRANT USAGE ON SCHEMA app TO :"runtime", :"track";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO :"runtime", :"track";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO :"runtime", :"track";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"runtime", :"track";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" IN SCHEMA app
  GRANT USAGE, SELECT ON SEQUENCES TO :"runtime", :"track";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" IN SCHEMA app GRANT EXECUTE ON FUNCTIONS TO :"runtime";
