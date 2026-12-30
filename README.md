# Spanfold

**How long did the work actually take?** Two searches took 201 ms and 125 ms. The shorter one ran entirely inside the longer one. Together, they occupied **201 ms** of the request.

Spanfold reads an [OpenTelemetry JSON trace](https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding) on your machine. It shows the wall time covered by child spans, the time they spent running in parallel and the time left unexplained.

## Try it

[**Open the sample trace in your browser →**](https://gjmhandsome.github.io/spanfold/)

Select **Find passages**. The retrieval step took 416 ms of a 1.24 s request. Look for **125 ms** under **Time in parallel**. Then filter by **Errors only** to find the failed model call. Clear the filter to see the fallback.

Use **Open trace** for a file or a pasted export. To serve the same viewer locally, clone the project, run `node serve.mjs` and open [localhost](http://127.0.0.1:4173/).

![A request waterfall with the two overlapping index searches and a 125 ms parallel interval](qa/waterfall.png)

## Compare two recorded runs

Switch the sample menu from **Retrieval** to [AgentLab · Parallel](https://gjmhandsome.github.io/spanfold/#agentlab-parallel) or [AgentLab · Serial](https://gjmhandsome.github.io/spanfold/#agentlab-serial). Select **AgentLab run** to inspect the interval shared by two local file lookups. Each chart uses its own time scale.

| Recording | Shared time | Total |
| --- | ---: | ---: |
| [Parallel](docs/agentlab-parallel.json) | 399.79 µs | 3.00 ms |
| [Serial](docs/agentlab-serial.json) | 0 ns | 2.64 ms |

The reads overlapped in the first run, yet that run took longer. This pair cannot establish a performance trend. [Reproduce both files](https://github.com/gjmhandsome/agentlab/tree/main/experiments/paired-runs) or [inspect the same parallel run’s approval order](https://gjmhandsome.github.io/trace-review/#approved). These local measurements are separate from the synthetic retrieval example.

## Command line

Use Node.js 22.14 or newer. The CLI has no runtime dependencies.

```sh
git clone https://github.com/gjmhandsome/spanfold.git
cd spanfold
node cli.mjs docs/sample.json
```

The [sample](docs/sample.json) is a synthetic question-answering request across four services. In this extract, the embedding, two searches and reranker are direct children of the retrieval span.

```text
DURATION    SELF        PARALLEL    OPERATION
416 ms      64 ms       125 ms        Find passages [retrieval]
63 ms       63 ms       0 ns            Embed question [retrieval]
201 ms      201 ms      0 ns            Vector search [index]
125 ms      125 ms      0 ns            Keyword search [index]
88 ms       88 ms       0 ns            Rerank matches [retrieval]
```

Adding those four durations gives 477 ms, longer than the parent. Counting each covered instant once gives 352 ms. Subtracting that from 416 ms leaves 64 ms of **self time**. Those 64 ms could include queueing or uninstrumented work. The trace cannot tell us how much CPU time the service used.

Use `node cli.mjs path/to/trace.json --json` to export the analysis. Absolute timestamps and elapsed times in the output are decimal strings in nanoseconds. An unreadable or invalid file exits with code 1. Incorrect command syntax exits with code 2.

## How it works

```mermaid
flowchart LR
  file[OTLP JSON] --> read[Validate IDs and timestamps]
  read --> map[Group by trace ID]
  map --> tree[Resolve parents across services]
  tree --> sweep[Clip and sweep child intervals]
  sweep --> report[Text or JSON]
  sweep --> ui[Browser waterfall]
```

1. [Read the trace](docs/trace.mjs). Group by trace ID before resolving parents. Handle out-of-order spans and missing ancestors. A duplicate span ID in one trace or a cycle makes that trace ambiguous, so the entire import fails.
2. [Compute timing](docs/time.mjs). Clip each direct child's interval to the parent. Between consecutive event times, count active children. At least one means covered, at least two means parallel. Three children running together still count once. An end coinciding with a start creates no overlap.
3. [Inspect results](cli.mjs). Trace duration spans the earliest start to latest end. Multiple roots and missing parents are allowed. A child outside its parent gets a warning and keeps its reported timestamps.

The worst-case time is O(n log n) for n spans. The iterative tree walk uses O(n) space.

## Input and privacy

- Supply a single JSON object with `resourceSpans[].scopeSpans[].spans[]`. Use nonzero hexadecimal IDs, 32 digits for traces and 16 for spans. Use quoted Unix nanoseconds. Safe integer timestamps are also accepted. See the [upstream span definition](https://github.com/open-telemetry/opentelemetry-proto/blob/main/opentelemetry/proto/trace/v1/trace.proto).
- The limit is 5 MiB and 5,000 spans. The parser expects the JSON export format. Binary Protobuf, JSON Lines, Jaeger and Zipkin formats are outside its scope.
- Span attributes, events and status messages are omitted. Service names, operation names, IDs and timestamps remain in reports and can be sensitive. Review the output before sharing it.
- This is a timing viewer. It cannot correct clock skew, infer missing spans or establish the cause of a failure.

## Verify

```sh
npm ci --ignore-scripts
npm run verify
```

Verification includes strict TypeScript checks on JavaScript, Node tests and the CLI example. The [interval tests](tests/time.test.mjs) cross-check the sweep against independent unit bins for 300 reproducible cases. The [trace tests](tests/trace.test.mjs) cover precision, limits and broken hierarchies.

The [browser checks](qa/browser.mjs) use an installed Google Chrome. Run `npm ci --prefix qa --ignore-scripts` and `npm test --prefix qa`. They start an ephemeral loopback server, exercise seven widths, check keyboard focus, scan selected views with axe and verify that importing a trace initiates no network requests. Browser files are served from [docs](docs/) without a build step.

For a new example, try recording the same operation under two different conditions. Check the absolute times before comparing the lengths of bars.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
