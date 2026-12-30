# Getting everything back

Never restore over a running database. Use a new, empty folder and check the data first.

Both boxes hold the same two parts: one full database copy, and every change since.

1. Get the parts into `/restore/full` and `/restore/changes`.
   - 50 GB disk: `database/<newest>/` and `changes/`.
   - 20 GB box (`one-engine-backups`): `database/<newest>/full/`; unpack every `database/<newest>/changes/2*.tgz`,
     then `latest-partial.tgz`.
2. In `/restore/changes`, drop `.partial` from the last file's name. If a file without `.partial` has the same name,
   delete the `.partial` one instead.
3. Unpack `base.tar.gz` into an empty data folder owned by `postgres`, mode 0700. Use the same PostgreSQL major version.
4. Create an empty file `recovery.signal` in it, and add to `postgresql.auto.conf`:
   `restore_command = 'cp /restore/changes/%f %p'`
   To stop before a mistake, also add `recovery_target_time = '2026-12-31 14:05:00+00'` and
   `recovery_target_action = 'promote'`.
5. On Ubuntu the settings (`postgresql.conf`, `pg_hba.conf`) are in `/etc/postgresql/`, not in the copy.
6. Start PostgreSQL on that folder and check the newest sales.
7. Apps: `files/go-apps/` on the disk, `apps/*.tgz` in the 20 GB box. Go to `/opt/metadrive/go-publish`.
   The TS apps and the saved pages are in the database.
8. Server settings and mail: `files/settings`, `files/mail`, or `server/server.tgz`.
