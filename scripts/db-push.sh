#!/bin/sh
# Schema changes for `npm run build`: prisma/pre-push.sql, then `prisma db push`.
#
# They go over Prisma Postgres's direct host (db.prisma.io), because the
# pooled host the app uses at runtime (pooled.db.prisma.io, see
# src/lib/db-url.ts) pools by transaction, which schema changes can't run
# through. That's DIRECT_URL when it's set; otherwise DATABASE_URL, moved to
# the direct host if it names the pooled one (same user and password).
#
# Vercel also builds branches and pull requests ("preview" builds). Those must
# never change a database: nobody has approved them yet, and they may be
# pointed at production's. Only a production build, or one run outside Vercel,
# goes on.
set -e
if [ -n "$VERCEL_ENV" ] && [ "$VERCEL_ENV" != "production" ]; then
  echo "db-push: skipped, this is a Vercel $VERCEL_ENV build"
  exit 0
fi
if [ -n "$DIRECT_URL" ]; then
  DATABASE_URL="$DIRECT_URL"
else
  DATABASE_URL=$(printf '%s' "$DATABASE_URL" | sed 's#@pooled\.db\.prisma\.io#@db.prisma.io#')
fi
export DATABASE_URL
prisma db execute --file prisma/pre-push.sql --schema prisma/schema.prisma
prisma db push --skip-generate
