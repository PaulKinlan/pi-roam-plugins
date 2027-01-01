# Goal loops

Type either command as the first text of a new message in an idle Pi Roam session. Type `/` at the start of the message to find both commands under **Goal loops**. Selecting one inserts its name followed by a space. A template with the same name can rewrite the message before it arrives.

![The chat slash picker with autoresearch and goal under Goal loops](screenshots/commands.png)

## Install this plugin only

[Download goal-loops.zip](https://github.com/PaulKinlan/pi-roam-plugins/releases/latest/download/goal-loops.zip) and extract it to a permanent location on the Pi Roam machine. From the directory containing `goal-loops/`, run:

```sh
pi-roam plugin install "$PWD/goal-loops"
```

Requires Pi Roam 1.12 and Node.js 26.15.1 or newer. No `npm install` or other plugin from this repository is needed. You can also use the same commands from the repository root. Review the source before installing. [Updates and removal](https://github.com/PaulKinlan/pi-roam-plugins#update-or-remove-one-plugin).

## Choose the stopping condition

| You want | Start a new chat message with |
| --- | --- |
| A specific outcome | `/goal --rounds 4 Document the CLI flags and check each example against --help.` |
| A passing command | `/goal --check "npm test" Fix the parser tests without weakening assertions.` |
| The best score in a budget | `/autoresearch --rounds 5 Maximize requests per second. Keep the response tests green.` |

Use one loop at a time. Put options **before** the task. Only run checks you would run yourself. For noisy benchmarks, choose a stable input, measure several runs per candidate, report the median and set `--delta` above normal variation.

## `/goal`

```text
/goal --check "npm test" Fix the parser. All tests must pass and empty input must have a regression test.
```

Pi works through a checklist, then takes a separate verification turn in the same conversation. An incomplete review returns to work. Without `--check`, completion is the model's judgment backed by a written explanation. With `--check`, the plugin also requires the last direct Bash call matching that exact command during verification to succeed. Only specify a check you trust. The plugin doesn't run shell commands itself.

## `/autoresearch`

```text
/autoresearch --rounds 8 --patience 3 --delta 2 --target 80 Minimize median parser time in ms over 10 runs. Keep all tests green. Only change src/parser.ts. Leave the winning patch for review.
```

Pi measures a baseline, then tries one change at a time from the current best. Specify the metric, direction, scope, and correctness checks. A ready-made benchmark is ideal. It must run through direct Bash (not Code Mode), fail on guard failures, and print one score line, for example `METRIC min latency_ms=91.2` or `METRIC max throughput=245`. Pi can prepare the measurement command. Keep the candidate path stable so the exact same command works each time.

- The worker reads the tool results, not the model's score claims. After the baseline, each trial must run the same command exactly once with the same metric and direction. Ties, regressions, invalid measurements, and failed checks count as misses.
- Each continuation shows the scores, KEEP/DISCARD decisions, and best trial. `--delta` is a minimum absolute improvement in metric units (default 0, still strictly better). `--target` is inclusive. `--patience` stops after consecutive misses (default 4). An invalid baseline ends the experiment.
- Pi is instructed to isolate candidates, retain the best snapshot, abandon rejected versions, and recheck before applying a requested change. These file operations, the guard contents, and the final recheck are agent-managed. The plugin does not sandbox the agent, freeze scripts, or perform Git rollbacks. Review the winning diff and rerun checks before trusting it.

## Limits and interruption

Both commands default to 12 work rounds or experiments. Put `--rounds N` before the task to change this. Rounds and patience accept 1–100. Baseline, verification and final reporting are extra. Each round can involve many tool calls and incur model charges. Use **Stop** to interrupt immediately. A new input takes precedence over automatic continuation. Blockers, errors, resets, or more than 4,096 entries in this run can also stop the loop. Start a new command to try again; there is no background job.

The worker uses `beforeRequest` and `onYield`. It reads the current run's durable entries and reconstructs rounds without keeping a second log. Only a person-authored command at the start of the run activates the loop. Options are parsed before the task. Malformed commands and bare command names remain ordinary chat.

## Design references

- [Codex](https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex), [Antigravity](https://antigravity.google/docs/commands/goal), [Claude Code](https://code.claude.com/docs/en/goal): explicit stopping conditions, interruption, and completion checks.
- [Karpathy](https://github.com/karpathy/autoresearch/blob/master/program.md), [Pi](https://github.com/davebcn87/pi-autoresearch), [Claude Code and Codex](https://github.com/drivelineresearch/autoresearch-claude-code): keep the evaluation fixed, compare against the best, bound the run.
- [OpenCode](https://github.com/mittalsuraj18/opencode-auto-research), [Gemini](https://github.com/supratikpm/gemini-autoresearch), [Cursor and VS Code](https://github.com/ergenekonyigit/cursor-autoresearch), [cross-agent skills](https://github.com/coder-company/agent-autoresearch): guarded experiments, recorded decisions, and isolation.

## Development

Run `npm ci` at the repository root, then `npm test` and `npm run check` from the plugin folder. The harness test uses a scripted model; the scoring tests use synthetic tool records.
