# Contributing to Spanfold

Start with a question about timing. Show the parent and child intervals, the result you expected and the result you got. Please use invented IDs and synthetic times. Keep production traces, account details and credentials private.

Run `npm ci --ignore-scripts` and `npm run verify` with Node.js 22.14 or later. The runtime uses only standard APIs. Keep time arithmetic in integer nanoseconds. A change in the parser or timing rules should include a small regression test.

A useful pull request explains which input it handles, how the example output changes and how to verify the result. Mention any new limits or data that would be exposed in a report.
