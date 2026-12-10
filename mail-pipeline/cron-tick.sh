#!/bin/sh
# For cron on web hosting, which doesn't keep a program running: start this every minute.
#   * * * * *   /bin/sh /home/USER/mailsync/mail-pipeline/cron-tick.sh
# Each run: replies → Gmail drafts; fetch and sync when the last fetch is 10 minutes old or someone pressed
# "Check mail now"; a run that finds the last one still busy stops at once. What it does goes to out/watch.log,
# Python errors and failed code updates to out/cron-errors.log. See README.md.
#
# When the folder above is a git copy of the repo (read-only deploy key), it also pulls code updates about once
# an hour, between rounds. Never edit the code there by hand: a pull stops working while a file differs.
main() {
    cd "$(dirname "$0")" || exit 1
    mkdir -p out
    export TZ=Asia/Kolkata      # mail times and "today" are India time, whatever the server's clock is set to
    if [ -d ../.git ] && [ ! -e watch.lock ] && [ -z "$(find out/last-pull -mmin -60 2>/dev/null)" ]; then
        touch out/last-pull
        (cd .. && timeout 120 git pull -q --ff-only) >>out/cron-errors.log 2>&1 \
            || echo "$(date '+%F %T')  code update from GitHub failed (see above)" >>out/cron-errors.log
    fi
    exec python3 watch.py --tick >/dev/null 2>>out/cron-errors.log
}
main "$@"    # read in full before it runs, so a pull that replaces this file can't change it halfway
