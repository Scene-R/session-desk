# Session Desk v1 contract

Local Node 24 application, node:sqlite, no npm dependencies. Prototype 0.1.0.
Database path data/desk.sqlite (ignored). Six lanes A-F. User workspace default parent directory.

Store module `store.mjs` exports `DeskStore`; constructor(dbPath, workspacePath). Methods synchronous: snapshot(), createWork(payload), updateWork(id,payload), dispatch(), resume(id), close().
snapshot = {works:[], lanes:[{id,workId}], events:[], workspace, version}. Work = {id,title,description,status,lane,sessionUrl,files:[],checkpoint,nextAction,generation,revision,createdAt,updatedAt}. status pending/running/blocked/review/done. Events {id,workId,type,message,createdAt}. newest events first.
createWork accepts title(required),description,files (workspace-relative paths),sessionUrl optional. Initial pending, revision 0, generation 1.
updateWork requires expectedRevision; optional status, checkpoint,nextAction,sessionUrl; action 'handoff' increments generation and returns work to pending retaining checkpoint; action 'heartbeat' logs a check-in. On running assignment reservations reject overlapping file/folder paths (case insensitive Windows). done/review/blocked release lane; file reservations retained for blocked/review until done or handoff (document exact behavior).
dispatch atomically assigns pending works FIFO to available A-F lanes, skipping conflicts; never starts an AI session itself. Return snapshot. resume(id) returns {text} with task, files, checkpoint, next action, generation, workspace and guidance to inspect real files. Error objects use .status (400/404/409).

HTTP GET /api/state -> snapshot plus {integration:{...}}. POST /api/works -> work; PATCH /api/works/:id -> work; POST /api/dispatch -> snapshot; GET /api/works/:id/resume -> {text}; GET /api/codex/threads -> {threads:[],available,error?}; GET /api/export -> snapshot JSON. Mutations require same-origin and application/json. No unrestricted shell execution endpoints.
Frontend owns public/index.html, app.js, style.css only. Main owns server, integration, CLI, docs/root config. Store agent owns store.mjs and tests/store.test.mjs only. No other agent's files may be reverted.
