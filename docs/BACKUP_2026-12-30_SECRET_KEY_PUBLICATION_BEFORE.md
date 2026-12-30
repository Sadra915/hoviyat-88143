# HOVIYAT Secret Chat public identity key validation — pre-change snapshot
Date: 2026-12-30

Supabase project: `ejftgzrrjttntbsapjgz`

## Pre-migration metadata only

- The migration `20261229195500_hoviyat_secret_chat_public_key_validation.sql` was present in the Git branch but absent from the live Supabase migration history.
- The live `public.publish_secret_public_key(jsonb)` function was an older implementation that checked only object shape and the presence of four JWK fields. It did not reject a private `d` member, enforce P-256 coordinates, bound the object size, or apply a strict JWK field allowlist.
- The live function was executable by `authenticated` and not executable by `anon`.
- Key audit (counts only; no key values exported):
  - Profiles: 120
  - Profiles with a non-null Secret Chat public key: 14
  - Keys containing private `d`: 0
  - Wrong curve/type: 0
  - Malformed P-256 coordinate lengths/encoding: 0
  - More than 8 JWK fields: 0
  - Invalid `key_ops`: 0
  - Invalid `ext`: 0
  - Unsupported JWK fields: 0

## Change safety

The migration applied after this snapshot accepts only public P-256 JWKs, rejects a private `d` member, enforces 43-character base64url coordinates, limits object size to 2 KiB, permits only standard public-JWK metadata, and keeps direct identity-key replacement fail-closed. It does not rewrite, rotate, export or delete any existing profile key.
