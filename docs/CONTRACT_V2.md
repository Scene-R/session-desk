# Session Desk v0.2.0-prototype.1

Reference layout: article Summary / Slots / Activity / Queue / Chat. Rebuild UI for everyday operation: compact dark navigation and header, readable dashboard, dedicated slots, searchable task board/list, per-task workspace details and history, connections/settings. Never imply actual AI execution from a lane reservation.

## Store (desk_store owner)
Keep SQLite schema v1; additive fields default on old records. work fields additionally:
- project: string default '기본 프로젝트' (group within bound workspace, NOT separate filesystem root)
- priority: 'high'|'normal'|'low', default normal
- checklist: [{id:string,text:string,done:boolean}], default [] (max50, unique ids)
- archived: boolean default false
createWork accepts fields above (archive false only) + existing. updateWork accepts title,description,files,project,priority,checklist along existing fields. Updating reserved paths must conflict-check atomically. Keep original existing behavior of status mutations.
action: 'pause' (status blocked, lane released, reservations retained), 'start' (running, reserves available lane), 'archive' (only done, hidden, no deletion), 'restore' (archived false), plus handoff/heartbeat. No-op repeated archive/restore may return same revision or increment; document. archived work cannot start/dispatch/edit until restore. Completed start requires handoff. Dispatch orders priority high > normal > low, then seq. Skip archived, conflicts.
getWork(id) returns {work: enriched snapshot work, events: ALL events for this work newest first}; GET /api/works/:id -> this. Snapshot retains max500 global events. Work-specific history must not lose older entries merely due global limit. pause/start describe management assignment, not external AI interruption.

## Main owner HTTP/runtime/MCP/manager
GET /api/state -> existing + runtime:{app:'session-desk',version,instanceId,pid,startedAt,appRoot,shutdownToken}. GET /api/runtime -> same runtime. POST /api/shutdown {token} validates process token, sends {ok:true}, gracefully closes only own HTTP server; does not stop AI/MCP. UI should show offline screen after shutdown, clear polling, offer reconnect and explain start.cmd.
GET /api/works/:id -> {work,events}; mutations same optimistic revision.
GET /api/codex/threads -> read-only threads with sessionUrl. UI can select a thread to prefill create form; does not start AI. Dedup UI warns if same sessionUrl already tracked.
Launcher manager.mjs start/stop/status: exact installation identity check before stopping, no arbitrary PID kill; start hidden detached Node, repeat start reuses same server, --open invokes browser at constant loopback URL. start.cmd/stop.cmd/status.cmd double click wrappers.

## UI owner public only
Views summary, slots, tasks (queue/kanban toggle), activity, connections. Summary system status/current work/needs attention. Slot A-F cards occupied (detail/start?pause/open linked session), empty (new work). Task search/project/status/priority/archive filters; detail tabs overview (edit title/description/project/priority/files), checklist, checkpoint/next action, per-work history and session connection. Quick start/pause/review/done/handoff/archive/restore actions with clear labels and no silent loss of unsaved input (confirm or save). Data-driven counts, no invented percentages/context usage.
Top server online state and '관제실 종료' confirmation using dialog, shutdown token. Offline page with restart instructions and reconnect. Reference main flow should be visibly useful, not static illustration.
Main owns docs and tests/server+manager; store agent tests/store only; UI owns public/* only. Preserve unrelated work.
