-- Functions that run with their owner's rights must search the caller's temporary schema last,
-- so a session cannot shadow a table they read there.
ALTER FUNCTION bots_check_link() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION bots_sync_links() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION bots_check_link() FROM PUBLIC;
REVOKE ALL ON FUNCTION bots_sync_links() FROM PUBLIC;
