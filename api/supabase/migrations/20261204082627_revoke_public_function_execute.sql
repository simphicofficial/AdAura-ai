-- Fix: PUBLIC kept EXECUTE on every adaura function.
-- Per-schema default privileges can only add to the global defaults, so the earlier
-- "alter default privileges in schema adaura revoke execute on functions from public" had no
-- effect. As a result adaura_api could call the worker-only claim_outbox and
-- mark_outbox_dispatched, which are SECURITY DEFINER and cross tenants.
--
-- Convention from here on: every migration that creates functions in the adaura schema ends
-- with this revoke and then grants each function to the roles that need it. The cloud test
-- test_no_public_function_execute enforces it.
revoke execute on all functions in schema adaura from public;
