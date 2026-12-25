# Writing a code map

One page that lets the next session go straight to the right file. Put it in the project's `CLAUDE.md`. If there is one already, add to it.

## Gather

1. List source files, leaving out dependencies and build output.
2. Find what uses what. For most languages, searching import lines is enough: for each shared file, list the files that import it.
3. Read the main entry points, and follow the one or two flows that matter most from start to finish.
4. Note database tables, outside services, scheduled jobs, and the names (never the values) of environment variables.
5. Find how the project is tested and deployed.

## Write

```markdown
# <Project> code map

<One or two lines: what it is, what it is built with, where it runs. Date written.>

## Folders
| Path | What it is |

## Rules
<What must not be done without asking: deploys, payments, live data. Only rules the user or the project states.>

## How <the main flow> works
1. `file` does this, then calls `file`.

## Where to change things
| Change | Files | Also affects |

## Checks
<Commands to run before calling a change done.>
```

"Also affects" is the most useful column. It is what someone would otherwise read the whole project to find out.

## Check

Confirm that every file named in the map exists. Leave out line numbers, because they go out of date quickly. Aim for under 100 lines: the page is loaded in every session in that folder.
