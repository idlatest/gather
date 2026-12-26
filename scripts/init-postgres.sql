-- Executed once by the official image on an empty volume.
-- The application can migrate its own schema without using the cluster administrator.
\set ON_ERROR_STOP on
\getenv app_password GATHER_DB_PASSWORD
CREATE ROLE gather_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE gather FROM PUBLIC;
GRANT CONNECT ON DATABASE gather TO gather_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA gather AUTHORIZATION gather_app;
ALTER ROLE gather_app IN DATABASE gather SET search_path TO gather;
