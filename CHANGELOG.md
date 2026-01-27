# Changelog

## [2025-12-23] - Architectural Migration: KV to D1

### Summary

Transitioned the primary persistence layer from Cloudflare KV (eventually consistent key-value store) to Cloudflare D1 (strongly consistent SQL database). This migration addressed scalability bottlenecks, ensured data integrity via relational constraints, and established a modern security model. After the initial migration, the codebase was further simplified to remove redundant "distributed system" logic that is no longer required with D1's strong consistency.

### Added

- **Relational Schema**: Defined a production-ready `schema.sql` including `users`, `happenings`, and `sessions` tables with appropriate indexes.
- **D1 Service Layer**: Implemented `D1LinkService` using structured SQL queries for high-performance event management.
- **Secure Session Management**: Added a `sessions` table to D1 to store cryptographically secure UUID tokens, replacing legacy username-based cookies.

### Changed

- **Auth Flow**: Refactored the entire authentication lifecycle to use D1. All users and sessions now reside in SQL.
- **Calendar Logic**: Optimized the iCal feed to perform relational lookups for `calendar_token` directly in D1, eliminating the secondary KV map.
- **State Synchronization**: Transitioned the frontend to a "D1-Optimistic" model. Simplified the state logic by removing the 10-second "Recently Added" consistency guard, as D1's strong consistency makes it redundant.

### Fixed

- **Consistency "Flicker"**: Permanently resolved the issue where new events would temporarily disappear from the UI during KV replication lag.
- **Vibe-Based Security**: Hardened the application against account hijacking by moving from plaintext username cookies to secure, database-backed session IDs.
- **Type Integrity**: Fixed 11+ critical TypeScript errors in the shared date-handling utility.

### Cleaned

- **Codebase Simplification**: Removed all redundant backend writes to KV and legacy migration shims.
- **Log Sanitization**: Standardized logs to use `console.debug` and `DebugLogger`, keeping the production output high-signal.
- **Debris Removal**: Deleted all temporary migration scripts and intermediate SQL files used during the transition.
- **Linter pass**: Reached 100% compliance with Biome linting rules.
