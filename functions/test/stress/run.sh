#!/bin/sh
# Usage: test/stress/run.sh [files...]   (run from functions/)
# Own emulator on port 8201 so it never collides with 8157 / 8080.
FILES="${*:-test/stress/*.test.js}"
exec firebase emulators:exec --config test/stress/firebase.stress.json --only firestore --project demo-kairos "node --test --test-concurrency=1 $STRESS_NODE_ARGS --test-timeout=1500000 $FILES"
