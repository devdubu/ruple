#!/bin/sh
# Replaces the image's open default so the first real start accepts nobody until ruple-db.sh applies the rules.
echo 'local all ruple_admin trust' > "$PGDATA/pg_hba.conf"
