#!/bin/sh
# For cron on web hosting, which doesn't keep a program running: start this every minute.
#   * * * * *   /bin/sh /home/USER/mailsync/mail-pipeline/cron-tick.sh
# Each run: replies → Gmail drafts; fetch and sync when the last fetch is 10 minutes old or someone pressed
# "Check mail now"; a run that finds the last one still busy stops at once. What it does goes to out/watch.log,
# Python errors to out/cron-errors.log. See README.md.
cd "$(dirname "$0")" || exit 1
mkdir -p out
export TZ=Asia/Kolkata          # mail times and "today" are India time, whatever the server's clock is set to
exec python3 watch.py --tick >/dev/null 2>>out/cron-errors.log
