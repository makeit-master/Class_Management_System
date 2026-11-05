# Calendar Sessions API (M21.2.1)

`GET /api/calendar/sessions` requires a valid access token and an active, approved ADMIN or TEACHER account.

- Required `from` and `to`: ISO 8601 timestamps including `Z` or an explicit UTC offset. The server compares absolute instants; clients must supply their local offset explicitly.
- The interval is `[from, to)`, with `from < to` and at most 45 elapsed 24-hour days. Sessions match when `startsAt < to && endsAt > from`, including sessions spanning the entire requested interval.
- Optional `classId`: UUID. ADMIN can read any active class; TEACHER can read only classes currently assigned to their teacher profile. Unassigned, foreign, unknown or archived classes return an empty list. A teacher account without a profile receives 403.
- Optional `page` (default 1) and `limit` (default 100, maximum 200): positive decimal integers. Offsets exceeding signed 32-bit range are rejected. Repeated and unknown parameters are rejected with 400.
- Returns `{ success: true, data: { items, pagination: { page, limit, total, totalPages } } }`. Items sort by `startsAt`, then `id`; timestamps serialize in UTC. All session statuses are included. Empty results have `totalPages: 0`.
- Pagination reads are independent queries; concurrent changes can affect totals or page membership. Clients can refresh the range after edits.

This endpoint reads **ClassSession**, the actual meetings used by attendance and tuition. It does not expand recurring **Schedule** rules or create/update sessions.

## Regression checks

From repository root:

```
npm run build --workspace=@cms/api
npx tsx --test apps/api/src/tests/calendar.test.ts
npm run build
```

Calendar HTTP tests use real Express routing and JWT verification, with isolated Prisma delegate stubs and an unreachable database URL. They never write database records. PostgreSQL query execution is not covered by these automated tests; database-backed tests require a separately verified isolated database.

## Next milestone: M21.2.2

Implement recurring Schedule CRUD separately. Define weekday numbering, local time/timezone policy, overnight rules and deletion behavior for linked ClassSessions before adding writes. Editing a recurring Schedule must not implicitly regenerate or delete actual sessions, attendance records or tuition data. No schema migration is required for M21.2.1.
