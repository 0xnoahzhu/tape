# Architecture

Tape is an Electron app built by Vite 8 into these bundles:

| Bundle | Source | Output | Notes |
| --- | --- | --- | --- |
| main | `src/main` | `out/main/index.js` (ESM) | Owns the IB API connection, persistence, OS integration |
| db worker | `src/main/db/worker.ts` | `out/main/dbWorker.js` (ESM) | SQLite on a worker thread (see *Database*) |
| preload | `src/preload` | `out/preload/index.cjs` (CJS) | Exposes `window.tape` (typed `TapeApi`) via `contextBridge` |
| renderer | `src/renderer` | `out/renderer` | React 19 + zustand; no Node access (sandboxed) |

`src/shared` holds types and pure helpers used by both sides (no Electron or DOM imports).
The app has no npm runtime dependencies: the TWS API client and the database are in-repo and use
only Node built-ins (`node:net`, `node:sqlite`, `node:worker_threads`); React and zustand are bundled
into the renderer.

## Data flow

```
IB Gateway / TWS ──socket──▶ main (services) ──TapeEvent──▶ renderer store (zustand) ──▶ React
                              ▲                                   │
                              └────────── TapeApi (invoke) ◀──────┘
```

* The main process is the single source of truth for everything that comes from IB or is persisted
  (settings, watchlists, alerts, notifications in JSON files; market data caches in `tape.db`).
* The renderer receives a snapshot on startup (`getSnapshot`) and then push events
  (`src/shared/ipc.ts → TapeEvent`). `src/renderer/src/state/bridge.ts` applies them to the store.
* Renderer writes go through `window.tape.*` (`TapeApi`). The main process persists and broadcasts
  the new state back, so the renderer never keeps a diverging copy of persisted data.
* Quotes are subscription based (see *Quote subscriptions*); the API log is streamed on demand
  (see *API log*).

## Main process services

`src/main/context.ts` declares every service interface. `src/main/index.ts` creates them in order and
registers one `ipcMain.handle('tape:<method>')` per `TapeApi` method. Services reach each other lazily
through the shared `MainContext` (never inside their factory).

| Module | Responsibility |
| --- | --- |
| `store.ts` | JSON persistence in `userData` (settings, watchlists, alerts, notifications, window bounds); the lock PIN is not here (`lock/lockFile.ts`) |
| `db/` | `ctx.db`: SQLite caches in a worker thread (see *Database*) |
| `ib/tws/` | Dependency-free TWS API client (`IBApi`, see *TWS API client*) |
| `ib/connection.ts` | `IBApi` lifecycle, handshake, auto-reconnect, heartbeat, request/order id allocation, error routing |
| `ib/apiLog.ts` | Records every sent/received frame, on-demand streaming to the API log views, daily log files, retention |
| `ib/account.ts` | Account summary (with IB's own `Cushion` and `Leverage` tags), positions/portfolio (IB's average cost kept as sent; the `positions` event's `loaded` says IB has listed them since the last handshake, `positionEnd`), P&L (`reqPnL`; one `reqPnLSingle` per position: daily, unrealized and realized P&L and value, each cleared by IB's "no value"), exchange rates and the stock / option market values from the account updates (their `BASE` row, the account-currency total) |
| `ib/orders.ts` | Open orders of all clients, order status, place/modify/cancel, Cancel all (IB's global cancel), reconciliation with IB's lists, executions and commissions (today's, from `reqExecutions` on every connect) |
| `market/contracts.ts` | Symbol search, contract details cache |
| `market/quotes.ts` | Market data subscriptions, tick mapping, batching; demo simulator when `TAPE_DEMO=1` (development builds only) |
| `market/history.ts` | Historical bars per interval (see *Historical bars*) |
| `market/depth.ts` | Level 2 book |
| `market/options.ts` | Option chain parameters (`reqSecDefOptParams`) |
| `market/positioning.ts` | Open-interest scans for the options desk's Positioning tab: each option's open interest, volume and model on a probe line (`quotes.ts → probe`, 40 at a time), merged into one snapshot per underlying and trading day in the kv namespace `positioning` (kept by clearMarketData: IB has no history of it; the 180-day kv retention applies). The exposures (GEX / DEX / vanna / charm, zero gamma, walls, max pain) are computed in the renderer (`features/options/positioning.ts`) under the usual dealer assumption, which the tab can flip for calls |
| `market/corporateEvents.ts` | Upcoming earnings of the holdings: Wall Street Horizon, else IB's market scanner (see *Corporate events*) |
| `market/earningsScanner.ts` | The scanner fallback: each stock's next earnings date and time searched with `SCAN_nextEarningsDateTime_ASC` (see *Corporate events*) |
| `market/marketCheck.ts` | The active market data check (see *Market data check*) |
| `market/alerts.ts` | The alerts engine: the alert list (main is its only writer), the alert lines, evaluation, notifications (see *Alerts*) |
| `market/news.ts` | `ctx.news`: the login's API news providers (once per session) and the background headline checks of news alerts (see *Alerts › News*) |
| `market/alertEval.ts`, `alertWindow.ts`, `alertBars.ts` | Pure alert rules, re-arming, frequency and texts; the 3 / 5-minute price windows; the bars of indicator alerts (see *Alerts*) |
| `notifications.ts` | In-app notification list + OS notifications (see *Notification sounds*) |
| `notificationSound.ts`, `soundPlayer.ts` | Per-platform notification sound options; the macOS sound player (afplay) |
| `appearance.ts` | Theme (`nativeTheme.themeSource`), theme-matched dock/window icon and, via `finderIcon.ts`, the macOS Finder icon (see *Appearance*) |
| `menu.ts` | Application menu (localized), menu commands |
| `lock/` | `ctx.lock`: lock state, PIN, idle auto-lock, biometrics, Forgot-PIN reset, the PIN check on settings that weaken the lock (see *Lock screen*) |
| `ipcDispatch.ts` | The `InvokeResult` envelope around every handler and the lock's IPC allow-list |

### Connection

`connect()` → `connecting` → server version, `managedAccounts`, `nextValidId` → `connected`, then
every `onReady` listener (re)issues its requests; they run again after IB's 1101 (data lost). The
connection is never ready before `managedAccounts` has named the login's accounts (orders, account
updates and P&L name the account): without it 2 s after `nextValidId`, Tape asks again
(`reqManagedAccts`), and the 15 s handshake timeout ends an attempt that never gets it. With
auto-reconnect on, an unexpected close retries every 5 s, at most 10 times (`reconnecting`); so does
a failed first attempt of the reconnect that a host / port / client id change starts. A failed
manual connect is reported and not retried; `disconnect()` never reconnects. A `reqCurrentTime`
heartbeat every 30 s measures latency and health (below).

**Health.** A ready connection can still be unable to carry an order, which the status alone does not
show. IB's 1100 (TWS / IB Gateway lost its own connection to IB) sets `ConnectionState.ibLinkLost`
until 1101 / 1102, and so does 2110 (the link is broken): TWS says so to a socket that connects while
an outage is under way (a reconnect, a relaunch, a switch back to that Gateway), which never hears
the outage's 1100, since each new socket starts with the flag cleared. One notice per outage (a 2110
after its 1100 adds none). A heartbeat unanswered for 10 s sets `unresponsive` (a Gateway that hangs keeps its
local socket open, and the kernel answers TCP keepalives for it, so only an answer tells); the next beat
asks again without restarting the clock, and when it is unanswered too (about 40 s of silence) Tape
closes the socket itself, without `closeSocket` so the connection stays wanted, and auto-reconnect
(when on) takes over; with it off the connection ends as `disconnected` ("IB Gateway stopped
responding" instead of the usual disconnect notice; the API log notes both). That session ends when Tape closes the socket, not at its close event, as with any close on
purpose (`beginClose`): `api` is null and `isConnected()` false from then on, so a cancel made in that
moment is refused instead of being held by the TWS client for the next socket, which may carry
another login. Any answer clears it. The next handshake and a new session clear both flags. Meanwhile
`orders.ts` refuses `place()` / `modify()` before sending anything (`requireIbLink`, also after the
contract lookup), and the renderer first: `sendOrder` fails with the reason, the review's Confirm does
not arm and says why (it arms once the connection is back), a cancel and Cancel all are still sent
with a warning in their dialogs that they may not reach IBKR, and the top bar shows a red chip ("IBKR link lost (1100)", "IB
Gateway not responding"; its tooltip says what is held back, a click opens Settings › Connection, whose
status line and red dot say the same; `orderActions.ts → connectionHealthText`).

**Read-Only API.** IB's 321 "The API interface is currently in Read-Only mode" (any request id: at the
handshake it refuses `reqCompletedOrders` with reqId −1) sets `ConnectionState.readOnlyApi`: IB then
refuses orders and cancels. The next handshake (and a new session) clears it, and so does IB accepting
an order request of this client (`noteOrderAccepted`: the user turned the setting off meanwhile).
Nothing is refused on it, since it can be stale for a moment; the renderer warns: a red "Read-Only
API: IBKR refuses orders" chip in the top bar while connected (its tooltip and a click say where to turn it off,
`orderActions.ts → readOnlyWarning`), and a red line in the order review, the cancel dialog and Cancel
all.

**Sessions.** Moving to another Gateway, client id or account starts a new session:
`ConnectionState.session` increments and `onSessionChange(reason)` runs, between the previous
session's `onClosed` and the next one's `onReady`. `'params'`: host, port or client id changed, once
the old socket has closed (also while disconnected, e.g. a port changed after Tape gave up);
`accounts`, `account` and `isPaper` are cleared in the same state, since the new login is unknown
until its `managedAccounts`. `'accounts'`: `managedAccounts` on unchanged parameters lists other
accounts than the session's (the Gateway logged in to another user, e.g. IB Gateway's Live / Paper
switch on one port), before `nextValidId` makes it ready. The new session's `connection` event
reaches the renderer before anything the services send for it. A plain reconnect (same parameters,
same accounts) keeps the session, the account and paper / live, also through its retries: services
keep their state, so nothing is announced twice. On a new session the services forget everything of
the previous one at once: `orders.ts` its orders, fills and notice state, `account.ts` the summary
(a null `account` event) and positions; the renderer drops its mirrors and what was opened on that
session (`state/sessionReset.ts`: the order review, a cancel confirmation, Cancel all, the cancels
waiting for IB, the ticket, which starts fresh on the same instrument, the panels' order strips) and lists orders and fills only of the login's accounts
(`state/connectedLists.ts`, `lib/orders.ts → ofConnectedAccounts`; all of an advisor login's
accounts). The API log notes each new session. The first time a session is ready on a live account
(the first of the run, or one a switch started; never again on a plain reconnect) `becomeReady` posts a
'conn' notice "Connected to LIVE account U…" (`connectionModel.ts → connectionNotices.liveAccount`; the
id left out while Settings › Privacy hides account IDs).

### Orders

Orders are keyed by client id + order id (`orderMapping.ts → orderKey`), since order ids are per
API client. `reqAllOpenOrders` shows the orders of every client, but IB lets a client modify or
cancel only the orders it placed. Orders placed in IBKR Mobile, TWS or the web that no API client
has bound come as order id 0, client 0: no API client can name them. One rule says whether Tape can
cancel an order and why not (`shared/orderOwnership.ts → cancelBlock`: not connected, done, not
reported, `manual` (order id 0, or client 0 while Tape is another client), another client, another
account, already PendingCancel); the lists, the panels' strips and ⌘⌫ offer Cancel only where it
allows, and `cancel()` refuses the rest without sending anything. `cancelOrder` takes the order as
the list showed it (`OrderRef`: order id, client id, permId, account): main finds it by permId first,
then by client id + order id, and refuses "This order list is out of date" when the order it holds
under those ids is another (IB would apply the id to this client's order with that id).
`modifyOrder` takes an order id and refuses another client's order the same way. With client id 0,
orders entered in TWS afterwards are bound to Tape (`reqAutoOpenOrders`) and count as its own;
orders already open stay unbound (binding them would cancel and resubmit them at the exchange).
Tape has no read-only mode of its own: with *Read-Only API* on in TWS / IB Gateway, IB rejects
orders and cancels with error 321, and the renderer's toast adds where to turn it off
(`state/orderActions.ts → orderErrorText`; see *Connection* for the warning). Main's own order,
cancel and Cancel all refusals (not connected, another session, an out-of-date list, the IB link lost,
…) are fixed English texts in `shared/ipc.ts`, which `orderErrorText` shows in the user's language, as
the alert dialog does with its refusals; IB's texts stay as IB wrote them. Saved settings that
still have Tape's former read-only switch on get a one-time notice in the notification list saying
so (`store.ts`).

**Cancel all** (`cancelAllOrders`, `reqGlobalCancel`) is the only API path to orders placed in other
apps: IB cancels every open order of every account of the login, whichever app placed it. Main sends
it only for what the user confirmed (`CancelAllExpect`): unlocked, connected, the same session, an
account of the login, and the permIds of the active orders exactly the confirmed ones ("The order
list changed"), checked against Tape's list and then against IB's full list of open orders, which
main asks for right before the global cancel (this client gets no updates of other clients' orders,
so an order placed or ended in another app since the last list would otherwise be cancelled, or
counted, unseen; one placed elsewhere in the moment between that list's end and the cancel is still
reached). No answer to that list (the socket closed, 15 s without an end) sends nothing. Opening the
dialog asks for the lists too (`refreshOrders`), so it lists IB's current orders. After the global
cancel main asks for the open and completed orders again and resolves once the completed orders said
how the orders the list left out ended (`completedOrdersEnd`, or 3 s after the list when IB refuses
them), or after 6 s: of the confirmed orders, how many IB cancelled, how many filled, how many it no
longer lists without saying how (`unknown`, never counted as cancelled) and how many still work. The
toast names each (a warning unless all were cancelled), and when some still work the lists are asked
again 5 s later.

Orders, fills and notices belong to one session (see *Connection*). A plain reconnect keeps them:
known orders are not announced again, and fills found on reconnect are. A new session starts empty,
with the previous session's owed notices (a fill waiting for its commission, a rejection waiting for
its reason) given first, and its first load (open orders, today's fills) is not announced: order ids
and permIds name that login's orders, so keeping the previous ones would list another account's
orders as this one's and let a cancel or modify hit this login's order with the same id. The
renderer passes the session the user reviewed a request on (`PendingOrder.session`, a cancel
dialog's `ConfirmRequest.session`, the what-if estimates): `placeOrder` / `modifyOrder` /
`cancelOrder` / `previewOrder` / `cancelAllOrders` refuse it on any other session before sending
anything, and so does the renderer itself; a login change during a request's contract lookup
(`sameSession`) sends nothing either. Orders and modifies are also refused while TWS / IB Gateway lost
IB or does not answer (see *Connection › Health*); cancels and Cancel all are not. `ownOrder` refuses an order of an account the login does not
manage. What-if answers are reused per account and never past the socket's close.

**Answers and silence.** IB's silence is never reported as success. `place()` / `modify()` wait 2 s
and resolve `confirmed: false` when IB has not answered (an order sent, its updates still to come; a
MOC / LOC modify, which IB never echoes, always); the renderer then says "Sent #N: IBKR has not
confirmed it yet; check Orders" instead of "Submitted" / "Modified". A refusal that arrives within
60 s after such a wait is still announced (a rejected order, a "Modify … refused – order unchanged").
A modify counts only an `openOrder` that is not part of a list of open orders as IB's answer, or
one that shows its change. `cancel()` waits 4 s for IB to cancel the order (its 202 counts) and
resolves `Cancelled`, `PendingCancel` or `sent` (no answer); a refusal after the wait is announced
("Cancel of … refused"). A socket that closes during a wait ends it according to what was written
(the TWS client's `sent` event, as `market/ibRequest.ts`): a frame the client still held never
reached IB (place: "nothing reached IB", and sending it again is safe); one written may be at IB
(place: never "rejected" but an "unconfirmed" notice and `ORDER_UNCONFIRMED_MESSAGE`, its key kept,
so a reconnect to the same account lists the order and announces it; cancel: `sent`). When one leg
of a bracket fails, `withdraw` cancels the legs still alive, unless the entry has filled (the other
exit then protects the position); the error and the leg's rejection notice say what happened.

**Reconciliation.** One open-orders request is outstanding at a time (`openOrderEnd` names none; a
request that never ends frees the queue after 15 s, and one of a closed socket ends unanswered). At the
end of a full list (`reqAllOpenOrders`: every handshake, every 30 s while connected, when Portfolio ›
Orders or Cancel all opens (`refreshOrders`), before and after Cancel all), active orders it left out
are marked `notReported` ("Not reported by IB", nothing offered; `cancel()` and `modify()` refuse it,
and so does the ticket's Submit for an order loaded with Modify): they ended while Tape could not hear
it (disconnected; another client's order, of which this client gets no updates). The completed orders
IB answers right after say how: a cancel, rejection or expiry of an order this session knew as working
is announced once. A fill of this client's order is announced by its execution; one of another app's
or client's order, whose executions never reach this client, gets a fill notice from its completed
order ("Buy 100 AAPL filled", kind `fill`), and an execution of it that IB reports later is not
announced again. At `completedOrdersEnd`, or 3 s after the list when IB refuses `reqCompletedOrders`
(Read-Only API), each one left is announced as "no longer working" and dropped. The 30 s refresh
(`refreshLists`) skips while a full list is asked already, while Cancel all waits for its own, and while
TWS / IB Gateway has lost IB or does not answer; it asks for the completed orders only while IB has not
refused them with 321 (Read-Only API). A modify's own-orders list (`reqOpenOrders`; every client's for
client 0, whose `reqOpenOrders` would bind TWS orders) never sweeps, and a session change forgets the
marked orders without a word. A modify still counts only an `openOrder` outside such a list as IB's
answer (or one showing its change).

Time in force and trading session (`shared/orderTiming.ts`) are checked by the same rules in the
order ticket, which disables choices that do not combine and says why, and in `orderBuilder.ts`,
which refuses such requests from any caller. A request carries `tif`, `session` and, for GTD,
`goodTillDate` ("yyyyMMdd HH:mm:ss US/Eastern"; the ticket defaults it to the next session close
from the contract's liquid hours, the end of the day's last session on exchanges with a lunch
break). Sessions are sent as:

| Session | Contract | Order |
| --- | --- | --- |
| Regular hours | SMART | `outsideRth` off |
| Extended hours | SMART | `outsideRth` on: US stocks 21:00 the evening before to 20:00 New York (23x5) |
| Early | `EARLY` (primary exchange set) | DAY, `outsideRth` off; IB cancels it at 21:00 |
| Early + Day | SMART | DAY, `outsideRth` on, `includeEarly` (server version 228, protobuf only) |

IB's 23x5 hours (December 6, 2026; checked live on 2026-12-08: AAPL's `tradingHours`
`20261207:2100-20261208:2000;…`, SMART `useRTH` 0 bars through the night) put US stocks' night on
the exchanges: outside RTH now runs 21:00–20:00. The 20:00–21:00 pause is IB's **Early** session on
ATSs (IBEOS, Blue Ocean; Sundays from 18:00), with TIFs "Early" and "Early + Day" (24 h) that
replaced "Overnight" and "Overnight + Day". The `OVERNIGHT` venue was retired (IB rejects orders sent
there; history answers 200 "No security definition"), and the API's `includeEarly` replaced
`includeOvernight` (deprecated) in API 10.53 (server version 228, `EARLY_SESSION`). IB's routing
(TWS API docs, *Early Trading Session*): Early alone is the `EARLY` exchange with TIF DAY and without
`outsideRth` ("should not include the Order.outsideRth flag"); Early + Day is SMART with
`includeEarly` and DAY. `includeEarly` (Order field 146) and `conditionsIncludeEarly` (147) exist
only in protobuf, and below server version 228 IB does not know the `EARLY` venue (200 "No security
definition" for a 193 client on a 228 Gateway), so `orders.ts → prepare` refuses both sessions below
228 (`EARLY_NEEDS_UPGRADE`: update TWS / IB Gateway, or choose Extended hours), and
`encoder.ts → checkOrder` refuses an order carrying the flags below 228 (503). IB's FAQ: limit orders
only, DAY only, Monday–Thursday 20:00–21:00 and Sunday 18:00–21:00 ET (no Friday session),
outside-RTH orders are not active in the Early hour. `timingProblems` refuses for both sessions
anything but DAY limit orders on US dollar stocks (`earlyInstrument`, `earlyType`, `earlyTif`) and
brackets, icebergs, conditions and good-after times (`earlyBracket`, `earlyIceberg`,
`earlyCondition`, `earlyGoodAfter`); `orderRules` refuses all or none, sweep to fill, discretion and
a directed route (`aonSession`, `sweepSession`, `discretionarySession`, `routeSession`).

What-if orders on the live account (AAPL, 2026-12-08 02:40 New York, outside the Early hour; a
what-if is not placed, so an acceptance is weaker than a real order's):

| Check | `EARLY` venue | SMART + `includeEarly` |
| --- | --- | --- |
| LMT DAY | accepted (margin and commission; echo TIF "DAY"); with `outsideRth` also accepted | 10378 "EARLY order is not supported." |
| MKT, STP | 387 | 10378 |
| GTC, IOC | 201 "time-in-force … is invalid" | 10378 (GTC) |
| Iceberg / all or none / sweep to fill | 10255 / 10257 / 10267 | 10378 |
| Discretion, good-after time | accepted | 10378 |
| Price condition with `conditionsIncludeEarly` | 10379 "not supported for this instrument or is not enabled for this account" | 10378 |

Every Early + Day request got 10378, so Early + Day is not confirmed on any account yet; the
toast adds what to choose instead (`orderActions.ts → orderErrorText`). Discretion and good-after
stay refused: on the paper account IB dropped discretion on the OVERNIGHT venue without a word and
refused good-after there (201), and a what-if does not show either. Brackets and modifies cannot be
checked with a what-if.

IB's `liquidHours` listed a whole 21:00–20:00 day for the following Monday (`20261213:2100-20261214:2000`); the default GTD
expiry takes a range longer than 12 hours as a 16:00 close.

On the paper account IB accepted DAY, GTC, GTD, IOC and OPG (as limit or market on open) for US
stocks, FOK only for options (201 for stocks), OPG not for SMART-routed options; it ignores outside
RTH for IOC, FOK and OPG (2109). Bracket children take the parent's TIF, and IB rejects a stop-loss
with IOC or FOK (201), so a bracket cannot use IOC, FOK or OPG. Directly routed orders (a route
chosen in Advanced): with the API precaution "Bypass Redirect Order warning for Stock API orders"
off, IB refuses them (10329) and the toast says where to turn it on. `orderMapping.ts` maps the
Early TIFs ("EARLY", "EARLY + DAY", compared without spaces and case, the `EARLY` venue and
`includeEarly`, and the former "OVERNIGHT", "OVERNIGHT + DAY", the OVERNIGHT venue and
`includeOvernight`) and `goodTillDate` back into `WorkingOrder.session` / `tif` / `goodTillDate`
(the contract stays the SMART one, and neither venue reads as a directed route), so the orders
list, notifications and "Modify" keep them. A working order cannot change its session (IB answered
105 for another venue, 462 for `includeOvernight`; a modify of an Early order sends the `EARLY`
venue again with an empty TIF, so IB keeps the order's own; not yet checked against IB), and its TIF only between DAY and GTC or to IOC (462 for any change to or from
GTD or OPG; a GTD expiry can change): `shared/orderTiming.ts → tifChangeAllowed`. While modifying,
the ticket locks the session and the TIFs IB refuses, a "Modify" from any list starts from the
order's TIF, expiry and session (`store.ts → withModifiedTiming`), and `modify()` refuses other
requests without sending them.

IB rejects some orders only after taking them: an Inactive `openOrder`, then the reason (201).
`place()` / `modify()` do not count an Inactive order as accepted: they fail with that reason, or
when the 2 s wait ends with the order still Inactive. IB may also acknowledge an order
(PreSubmitted) and reject it half a second later: for 5 s the renderer replaces the "Submitted" /
"Modified" toast with the failure (`state/orderActions.ts → watchLateRejection`), and the bracket
the order belongs to is withdrawn as above. The rejection notification waits up to 1 s for the
reason, and a request is announced as rejected once (the order IB reported, or else the request).

**Last price.** Portfolio › Orders and the Trade page's activity panel show the current price of
each order's instrument in a Last column beside the order price (`orders/lastPrice.ts`): an
option's mark, else its bid / ask midpoint (`options/chain.ts → markOf`: an option's last trade is
often hours old), else its last trade; a combo's net midpoint, else its last; anything else its last
trade, else `lastPrice`'s fallbacks; "—" without a quote. Its tooltip has the price in full (a narrow
cell cuts it) and how far the limit or trigger (a trailing order's current stop) is from it, in
percent of it ("Limit −0.43% from last"; nothing for market and offset-priced orders, or when either
price is not positive, as a combo's net can be), or, without a price, the line's error
(`lastCellTitle`). The orders' own instruments are quoted (an option its own quote, a combo its combo
quote, a pair its rate; one line per instrument, shared with any other owner) only while the list
shows, under the owners `orders` and `symbol-orders` (the panel's Open orders tab), which count as
visible (`subscriptions.ts`).

#### Order types and attributes

Everything else about an order is checked by `shared/orderRules.ts`, again in the ticket and in
`orderBuilder.ts` (which refuses for any caller): the prices each type needs, which instruments,
sessions and TIFs a type takes, fill attributes, IB algos and their parameters, conditions,
bracket stop types, adjustable stops, OCA groups, directed routing, combo routing and forex cash
quantities. `orders.ts → prepare` also checks the contract's own list from IB
(`ContractInfo.orderTypes`: `MIT`, `MIDPX`, `AON`, `ALGO`, `COND`, …; MES lists no `AON`, `MOC`,
`LOC` or `MIDPX`, exactly what IB refused for it) and its valid exchanges. The list is not complete
(stocks list `CASHQTY`, which the API refuses with 10244), so the static rules always apply. What IB
answered on the paper account (DUP899854, server version 193, outside regular hours):

| Item | IB fields | Paper account |
| --- | --- | --- |
| MIT / LIT | `auxPrice` trigger (+ `lmtPrice`) | stocks, options, futures, forex; MIT ignores outside RTH (2109), so regular hours only |
| MOC / LOC | (+ `lmtPrice`) | stocks; DAY only (201 for GTC); a modify gets no `openOrder` back, so `modify()` reports it sent, not confirmed, and asks `reqOpenOrders` (the order shows PendingSubmit with the new values) |
| MTL | – | stocks, options, futures; regular hours |
| TRAIL LIMIT / TRAIL LIT | `auxPrice` or `trailingPercent`, `trailStopPrice`, `lmtPriceOffset` | the initial stop is required, and exactly one of limit price and offset (321); IB reports `lmtPrice` as stop + offset, so the offset is read back |
| TRAIL MIT | as TRAIL | accepted |
| MIDPRICE | optional cap in `lmtPrice` | US stocks only (387 for options, futures, the former OVERNIGHT venue); regular hours only (321) |
| REL | `auxPrice` offset or `percentOffset`, cap in `lmtPrice` | accepted (IB's docs say not on paper) |
| SNAP MID / SNAP MKT | `auxPrice` offset | IB ignores a cap (echoes `lmtPrice` 0) |
| PEG MID | `auxPrice` offset, cap | accepted on SMART (387 on NASDAQ); regular hours only (IB drops outside RTH: the echo has `outsideRth` false) |
| MIT / LIT / TRAIL MIT / TRAIL LIT | `auxPrice` trigger (trailing: `trailStopPrice`) | a buy triggers below the market, a sell above: a trigger already through the market fills at once (a BUY forex TRAIL LIT with its trigger above filled on paper), so the ticket starts on the touched side and refuses the wrong one |
| All or none | `allOrNone` | stocks and options; 10257 for futures, combos, bracket children and with an IB algo; 201 with an iceberg |
| Minimum quantity | `minQty` | options only (10256 for stocks and futures) |
| Hidden | `hidden` | stocks (SMART, NASDAQ, ARCA); 10255 with a display size; 201 with TIF OPG ("Only DAY/LIMIT allowed for hidden order"; GTC and GTD accepted) |
| Sweep to fill | `sweepToFill` | stock limit orders via SMART (10267 for options) |
| Discretionary | `discretionaryAmt` | stock and option limit orders; options at most 10 % of the limit (201) |
| Iceberg | `displaySize` | limit orders; 10255 on stops and directed stock orders; stock icebergs on SMART answered 201 "multiple of lot size" at night (to be checked in regular hours) |
| Trigger method | `triggerMethod`, `PriceCondition.triggerMethod` | 1–8 accepted on stops; IB also takes "last" for forex, where it can never trigger, so forex offers default, bid/ask and midpoint only |
| IB algos | `algoStrategy`, `algoParams` (switches 1 / 0, times "HH:MM:SS US/Eastern") | regular hours only (201); a modify keeps the algo only when it is sent again, changes its parameters, but refuses dropping (440) or adding (439) one; TWAP refuses `strategyType` (443); accumulate / distribute wants its active times as "HH:MM:SS" UTC (10315), and without them IB fills in both ends at the time of placement (read back as no window); no hidden (152), sweep, discretion (201), display size (10255) or minimum quantity (10256); DAY only, GTC also for Adaptive and AD (201 for the others, GTD, IOC and OPG); no good-after time (201) |
| Conditions | price (index on its exchange), time (after only), percent change, volume (int32), margin, execution; AND / OR; `conditionsCancelOrder` | conditional submission only for LMT, MKT, MIDPRICE, REL, SNAP (148: Tape allowed stop orders before); cancel only LMT and MIDPRICE; a modify changes values (price, time, trigger method, incl. ext. hours) but silently ignores adding, removing, switching submit / cancel, an operator or an AND / OR |
| Bracket stop-loss | STP, STP LMT, TRAIL, TRAIL LIMIT child | trailing children only under LMT / STP LMT parents (328); children never take all or none; IB puts the children in its own OCA group (type 3), which is not shown as the user's |
| Adjustable stop | `triggerPrice`, `adjustedOrderType`, `adjustedStopPrice`, `adjustedStopLimitPrice`, `adjustedTrailingAmount`, `adjustableTrailingUnit` | on a bracket stop-loss and on a standalone stop |
| OCA | `ocaGroup`, `ocaType` 1 / 2 / 3 | one type per group (201); group or type cannot change on a working order (10326 / 10327) |
| Directed routing | contract `exchange` | stock LMT / MKT / STP on NASDAQ, ARCA, IEX…; `validExchanges` names them ("NASDAQ", not "ISLAND": 464). An echo's venue is read back as a route only for a stock IB reaches through SMART (known from this client's own orders; otherwise US dollar stocks): a SEHK stock's venue is its own exchange (`orderMapping.ts → SmartRouted`) |
| Combos | `smartComboRoutingParams` NonGuaranteed=1 | kept on modify; combos take LMT and MKT |
| Forex cash quantity | `cashQty`, `totalQuantity` 0 | IB computes the quantity; stocks refuse it (10244) |
| What-if | `whatIf`, `transmit` | `openOrder`s flagged whatIf, no `orderStatus`: for a stock limit order first one with a placeholder commission 0 and IB's price-band notice, then one with margin before / change / after and the commission (a min–max range for limit orders); `preview()` merges the parts, the later commission replacing the placeholder |

Not offered, with IB's answer: MKT PRT / STP PRT (387 for stocks and MES), TIF AUC (201),
`postToAts` (10274), AccuDistr (201), stock cash quantities and fractional shares (10244 / 10243),
PEG MKT and PASSV REL (387), hedge children (10063 for a USD stock), crypto (no answer on paper).
Not offered by choice: SNAP PRIM and the auction order (directed venues only), VOL, PEG STK and PEG
BENCH (options-desk pricing models with many inputs), scale orders (ScaleTrader's dozen fields,
408–449), per-leg combo prices and combo-only types such as REL + MKT, `autoCancelParent`,
`manualOrderIndicator` (not required by IB for paper futures orders), the `advancedErrorOverride`
"send anyway" (IB Gateway's precaution settings are the intended control), GTD by `duration`, DTC
and the GTC active window (covered by GTD and good-after time), T+0 and pre-borrow, third-party
algos (live accounts only), and every institutional, advisor (FA allocation, model code),
regulatory (MiFID II, soft dollars) or deprecated field (`eTradeOnly`, `firmQuoteOnly`,
`nbboPriceCap`: 10268–10270). Other fields newer than server version 193 (`postOnly`,
`seekPriceImprovement`, `deactivate`, …) are in the protobuf schema but not sent yet. Exercising or lapsing
options is a separate request (`exerciseOptions`), not part of an order, and has no client method
yet.

A modify replaces the whole order at IB: `orders.ts → modify` fills in the working order's attributes
the request leaves out (`orderRules.ts → withOrderAttributes`; `false`, 0 and '' turn one off) and
refuses, without sending, what IB refuses or ignores (`modifyProblems`: instrument, side, order type,
algo, OCA group, conditions added / removed / switched or their operators and joins changed,
destination, combo routing, trigger method (kept without a word), sweep to fill (off ignored, on
201), a relative order's percent / amount offset (201), any change to a forex order sized by cash
(10241), and dropping a discretionary amount, good-after time or note: an empty field keeps IB's
value). IB answers a modify it refuses with the unchanged order first and its reason (201) right
after: `modify()` does not take an echo that still shows the old quantity or price it changes, and
after an echo that cannot show the change (only an attribute changed) waits 500 ms for a refusal.
`orderMapping.ts` maps every attribute back into `WorkingOrder`, so lists, notifications and
"Modify" keep them. A modify whose good-after time ("HH:MM") is unchanged sends IB's own date and
time back (`sameGoodAfter`): rebuilt from "HH:MM" after that time has passed, it would hold an
already active order until the next weekday.

`previewOrder` (`orders.ts → preview`) sends the order without its bracket as a what-if under a
fresh order id and returns IB's estimate (`OrderPreview`); the what-if `openOrder`s never become a
working order. IB answers in parts (commission and notice, then margin, a few ms apart): they are
merged, and the answer is complete with the margin or 400 ms after the last part. Previews go one at
a time, an identical request within 10 s is answered from the previous one, and IB's answer is
awaited 8 s. It sends an order to IB, so it is refused while Tape is
locked (`LOCK_POLICY`), and an order that is not a what-if one is never sent from there (fail
closed). The API log marks IB's what-if answers `whatIf=1` with their estimate (margin changes,
commission), so they do not read like working orders.

### Notifications, do-not-disturb and the lock

`notifications.ts` adds every notification to the bell list (`notifications.json`) and shows an OS
notification when `notificationModel.ts → shouldShowSystem` allows it. Order and fill notices
(`ib/orders.ts`, texts in `orderMapping.ts`) name the account in their title, as the option risk
notices do: "Buy 100 AAPL submitted · PAPER DUP899854", "AAPL: bought 100 shares · LIVE U18630011"
(zh 模拟 / 实盘; `accountTag`, `withAccount`): the order's or execution's own account (the one a request
was sent for), else the session's, its id left out while Settings › Privacy hides account IDs, never
PAPER / LIVE. A notice owed to the previous session (a fill waiting for its commission, a rejection for
IB's reason) is given when Tape moves to another account, named by its own account only: the
connection already names the new one. The account is kept on the notice too (`AppNotification.account`,
on `order`, `fill` and `opt` only): a click on a fill or order notice leads to Portfolio › Trades or
Orders only while that account's login is connected (`notifications/model.ts → notificationTarget`,
`notificationModel.ts → viewForKind`), else it opens the instrument, since those lists are the connected
login's. The bell and the critical toast apply Settings › Privacy when they show a notice
(`notificationText`): with account IDs hidden, an id stored in an earlier notice is left out too.

* **Critical** (`AppNotification.critical`, accepted on `order`, `conn` and `opt` only, also when the
  renderer asks): an order rejection, a cancel or modify IB refused after Tape's wait, and an order
  the closing connection left unconfirmed (`ib/orders.ts`: the order is not what the user believes);
  the connection closed (also by Tape when IB Gateway stopped answering) or given up and IB's 1100
  (`ib/connection.ts`); an option at risk of assignment or a short option's loss (the renderer's
  `options/riskWatcher.ts`; not the expiry reminder). A critical notification comes through
  do-not-disturb (the per-kind switch still applies: turning off fills, order updates, the connection or
  option risk is confirmed in Settings), and the renderer shows a new one as an error toast too
  (`bridge.ts → toastCritical`, not behind the lock screen).
* **Do-not-disturb** is `settings.notifications.dndUntil` (Unix ms, or null), never open-ended:
  `shared/dnd.ts → dndEnd` gives an hour from now or the next 09:00 in New York, and the settings schema
  turns a past end into null and cuts a later one to `DND_MAX_MS` (25 h). The former boolean `dnd` is
  dropped on load; when it was on, the store posts a one-time notice that it was turned off
  (`storeSchema.ts → hadOpenEndedDnd`, like the removed read-only switch). The renderer's `DndIndicator`
  (top bar, left of the bell) and Settings › Notifications use `useDndUntil`, which re-renders when it
  ends by itself.
* **While locked** (`ctx.lock.isLocked()` when it is shown) the OS notification has a generic title by
  kind ("New fill", "Order rejected", "Order needs attention" for the other critical order notices,
  "Alert triggered", "Connection to IB lost", "1 new notification") and "Tape is locked…" as its body, also in the
  Windows toast XML; the bell list keeps the full text.

### Notification sounds

Each OS notification plays the sound of its category (`shared/notificationSounds.ts`): orders
(kind `order`: submitted, modified, cancelled, rejected, a cancel or modify refused, not confirmed,
no longer working), fills (`fill`, partial fills too, and another app's order that IB's completed
orders show filled) and
other (`price`, `opt`, `conn`, `sys`). `settings.notifications.sounds` holds one sound id per
category; defaults are distinct per platform (macOS Tink / Glass / Purr; Windows the IM, Reminder
and Default sound events). A sound only goes with a notification that is shown: none when Tape's
do-not-disturb is on (unless the notification is critical) or the kind's system switch is off, and
none with the Sound switch off or the category set to None (`main/notificationSound.ts`):

| Platform | How the sound plays |
| --- | --- |
| macOS | The notification is `silent: true`; once it is posted (its `show` event, so not when notifications are not allowed) Tape plays `/System/Library/Sounds/<name>.aiff` with `/usr/bin/afplay` (`main/soundPlayer.ts`, one sound at a time). Electron 44 passes `sound` to `UNNotificationSound soundNamed:`, which does not look in `/System/Library/Sounds` (only the app's `Library/Sounds` and its bundle), and the notification daemon on current macOS rejects any name that is not one of its ToneLibrary tones, bundled files included; every category would play the default sound. Trade-off: the OS Focus modes and the per-app "Play sound for notifications" switch do not mute Tape's sound (Tape's own do-not-disturb and Sound switch do) |
| Windows | `toastXml`: the toast Electron would generate (ToastGeneric, title, body, the theme's icon file as app logo; XML-escaped) plus `<audio src="ms-winsoundevent:Notification.*"/>` or `<audio silent="true"/>`, played by the toast itself, so Focus assist applies. Electron still creates the toast with `id` / `groupId` and its event handlers: a body click (no `arguments`) emits `click`, so opening the instrument works as before. `Notification.SMS` is not offered (the default scheme plays the IM file for it); a saved one resolves to the category default |
| Linux | No choice: Electron's libnotify backend ignores `silent` and `sound`, so the notification server decides. Settings shows no per-category rows |

Every platform's ids pass the settings schema, so a profile copied between machines loads; an id
the running platform lacks resolves to its default for the category (`resolveSound`). The ▶ in
Settings › Notifications calls `testNotification(category)`: a sample OS notification of that
category with its sound ("Sound sample: …"), not added to the bell (do-not-disturb still wins);
the sample is closed after 6 s or when the next one is posted, so it does not stay in
Notification Center / Action Center looking like a real order or fill.

### TWS API client (`src/main/ib/tws`)

An in-repo replacement for the parts of `@stoqey/ib` Tape uses (same `IBApi` method names, event
names and listener arguments), built on `node:net` and `node:events` only.

* `connection.ts` — the socket, the `API\0` handshake offering server versions 176..228
  (`messageIds.ts`; TWS / IB Gateway 10.x; `maxServerVersion` lowers the top for tests) and
  length-prefixed frames of NUL-separated fields.
* Protobuf (server versions 201+, TWS API 10.53): from 201 a frame's message id is a 4-byte
  binary integer, and protobuf messages carry their id plus 200 (`PROTOBUF_MSG_ID`). Requests move
  to protobuf one group at a time (`PROTOBUF_SINCE`, 203..213; `usesProtobuf`), so up to then a
  request is text with a binary id. `protoSchema.ts` has the field numbers, names and types of the
  messages Tape uses; `proto.ts` is the wire codec (varints, negative integers as 10-byte varints,
  doubles, packed lists, maps; unknown fields skipped); `protoEncoder.ts` writes a field only when it
  carries a value (proto3 presence, as IB's own client: text when not empty, flags when true; a
  condition's `isConjunctionConnection` / `isMore` always); `protoDecoder.ts` emits the same events
  with the same arguments as the text decoder (equivalence tests in `protoDecoder.test.ts`, and a
  read-only comparison of a 193 and a 228 session against IB Gateway: positions, portfolio,
  account values, contract details, option parameters, history, orders and statuses, news
  providers, head timestamps). The text format changes of 194..200 (`errorTime`, a historical-data
  end message, preview fields, `submitter`, `imbalanceOnly`, executions by days) are decoded and
  encoded per version. The API log names a protobuf frame by its base id and shows its fields as
  dotted paths (`messageSchema.ts → decodeProtoTokens`).
* `encoder.ts` / `decoder.ts` — requests and messages; `client.ts` is `IBApi`. Requests made before
  `nextValidId` are held and flushed after it; those held when the socket closes, or made while it
  closes (between `disconnect()` and the close event), are dropped, never sent on the next socket. Every frame sent and received is also emitted as
  `sent` / `received` (the API log records them). A text field with a control character is refused
  (`checkFieldText`, an `error` event; nothing is sent): a NUL would split the field and shift the
  rest of the frame.
* `sendQueue.ts` — every frame goes through one queue: at most 45 messages per second (IB allows
  50), a burst of 10 and then spread evenly, halved for 10 s after IB's error 100. Lanes: orders,
  then control / account, then market data (FIFO per lane; market data that waited 1 s goes ahead
  of younger control frames). A cancel whose request is still unsent removes both.
* Wall Street Horizon: `reqWshMetaData` / `reqWshEventData` (conId or JSON filter, fill flags,
  date range and limit, always sent: every supported server version has them) and their
  cancels; the answers are `wshMetaData` / `wshEventData` (104 / 105) with IB's JSON as text.
* News: `reqNewsProviders` (85, the message id alone) is answered by `newsProviders` (85: a count,
  then code and name per provider, no request id); `reqHistoricalNews` (86: reqId, conId, provider
  codes joined by "+", start and end "yyyy-MM-dd HH:mm:ss.0" or empty for the latest, total results,
  the options as tag-values) by one `historicalNews` per headline (86: reqId, time, provider code,
  article id, text, newest first) and `historicalNewsEnd` (87: reqId, hasMore). Every supported server
  version has them (115 / 117, the options 128), so nothing is gated; neither message has a version
  field, and IB has no cancel for a headline request. The headline request goes in the market data
  lane. The frames follow EClient / EDecoder (`news.test.ts`); none was recorded from a Gateway (the
  paper account has no API news). `tickNews` (84) and `reqNewsArticle` are not implemented.
* Market scanner: `reqScannerSubscription` (22) sends all 25 fields, every supported server
  version has them, with the filter tag-values (`scannerSubscriptionFilterOptions`) before the
  options; it goes in the market data lane and pairs with `cancelScannerSubscription`
  (`[23, 1, reqId]`), so an unsent pair is elided. `scannerData` (20, version 3, 16 fields per
  row) emits `scannerData` per row, then `scannerDataEnd`; IB has no end message of its own and an
  empty answer is a count of 0. The scanner parameters (19, 24) are not implemented. In the API log
  165 ("N items retrieved", before a scan's rows) is a notice and IB's 162 acknowledging a scanner
  cancel ("API scanner subscription cancelled") is not shown as an error; other 162s still are. The
  earnings fallback (`market/earningsScanner.ts`) is the only feature that sends scans.
* `pacing.ts` — per-request rules checked when a frame is written (the moment IB counts it):
  `reqMatchingSymbols` at most 1 per second; `reqHistoricalData` no identical request within
  15 s, at most 5 per contract + exchange + tick type within 2 s, at most 60 per 10 minutes
  (BID_ASK counts twice). A frame whose rule is full is passed over by the frames behind it.
  Services therefore do not pace these requests themselves.

### Database (`src/main/db`)

`ctx.db` (`db/types.ts`) persists caches of what IB would otherwise have to send again (bar series
in `bars`, JSON documents by namespace in `kv`); Tape keeps no records of its own there. It is
`userData/tape.db`, opened with `node:sqlite` in a worker thread (`worker.ts` → `server.ts` →
`sqlite.ts`), so database work never blocks the socket or IPC; the main side (`client.ts`) is an
async RPC.

* Schema (`schema.ts`): `series` (`key`, `retention`, `last_access`, `bar_count`) + `bars`
  (WITHOUT ROWID, clustered by series and time), `kv` (`ns`, `key`, JSON, `updated_at`). WAL;
  versioned migrations (v2 added `last_access`, set to the migration time, and `bar_count`,
  counted once; v3 replaced the `intraday` flag by the retention class `seconds` / `minutes` /
  `hours` / `daily`, taken from the bar size in the series key; every bar is kept; v4 gave the
  former NAV samples an account; v5 dropped the `nav` and `executions` tables with their indexes,
  so `tape.db` holds caches only).
* Writes never reject (best-effort, logged); writes that arrive together commit in one transaction.
  Reads reject on database errors.
* Series access: every `bars.get` / `bars.put` notes the series in the worker's memory; its
  `last_access` (unix ms) is written at most once an hour per series, in one transaction for all
  pending series when the worker is idle (and on close).
* Retention policy (`db/types.ts`), so the file cannot grow without bound:

  | Data | Kept |
  | --- | --- |
  | Seconds bars (1–30 secs) | 6 days (the cache serves 5: the newest session stays shown over a weekend plus a Monday holiday; about four sessions, 57,600 one-second bars each) |
  | Minute bars (1–20 mins) | 30 days |
  | 30-minute and hour bars (30 mins–8 hours) | 400 days, so a year of them (and a 1M range of 30-minute bars) stays cached; a series left empty (any of these) is removed |
  | Any series (in practice daily and longer) | Evicted with its coverage and head timestamp when not read or written for 90 days |
  | Size cap | Above 512 MB (`tape.db` + WAL), series are evicted until the data is under 80% of the cap: first those not used for 7 days (seconds, then minutes and hours, then daily; least recently used first), then the recently used ones, least recently used first (the chart on screen goes last) |
  | `kv` (contract details, option chains, coverage, head timestamps, the last market data check) | Entries not rewritten for 180 days are deleted |

* Maintenance runs in the worker about 2 minutes after startup and then every 6 hours, once the
  port has been quiet for 5 s: retention deletes, the size cap, `PRAGMA incremental_vacuum` in
  steps, `wal_checkpoint(TRUNCATE)`, `PRAGMA optimize`. It is a generator of steps: one transaction
  deleting at most 5,000 rows (up to about 10 ms), or one `incremental_vacuum` whose page count
  follows the measured time of the previous one to take about 5 ms (a fixed 8 MB step took
  25–80 ms). The worker runs steps in slices of 20 ms, ending a slice before a step that would
  overrun it if it took as long as the one before, and reads its queue between slices: a request
  waits at most about one slice, and maintenance pauses until the port is quiet again. A series
  is evicted oldest bars first, its coverage and head timestamp (`kv` `coverage`, the head only
  when no other series of the contract shares it) with the first chunk; a series read or written
  again meanwhile is left alone.
* Evictions reach the main side as an `evicted` message before the worker reads its next request
  (`ctx.db.onEvicted`). The history service drops its in-memory coverage of those series (and
  deletes a coverage document it may have written from that copy in the meantime), so an evicted
  series is fetched again instead of being answered from bars that are gone. A load whose bar
  read was answered after the eviction while it held the old coverage (`pairedRead`) does not
  trust that coverage: the newest bars load cold, a page reads again.
* Settings › Market data › Local cache shows `getCacheStats()` (file + WAL size, series, bars)
  and `clearMarketDataCache()` deletes bars, series and the `coverage` / `contract` /
  `secdef` namespaces (dropping and recreating `bars`: about 0.1 s for millions of rows, much
  faster than deleting them; requests wait for that statement), then returns the freed pages in
  the same vacuum slices, serving other requests in between (0.2–1 s of vacuum steps for a full
  cache), and answers once the space is back and the WAL truncated; other `kv` namespaces are kept.
  Listeners hear `'all'` before the clear is sent.
* A corrupt or unreadable file is moved aside as `tape.db.corrupt-<ts>` and recreated; a file from a
  newer Tape version, or a worker that cannot start, falls back to the in-memory implementation
  (`memory.ts`, also used by tests). `close()` runs on quit.

### Historical bars

`market/history.ts` answers `getHistory` (the newest bars, a chart's window) and `getOlderBars`
(pages while scrolling back) from the bar cache, asking IB only for what the cache lacks (the
header of `history.ts` describes coverage, tails, paging and scheduling; `historyPages.ts` lists
what IB was seen to do). Intervals (`shared/timeframes.ts`, `historyParams.ts → TIMEFRAMES`):

| Interval | IB bar size | First window | Page (at most) | Retention |
| --- | --- | --- | --- | --- |
| 1s | 1 secs | 1800 S | 1800 S | seconds |
| 5s | 5 secs | 3600 S | 7200 S | seconds |
| 10s / 15s | 10 / 15 secs | 14400 S | 28800 S | seconds |
| 30s | 30 secs | 28800 S | 57600 S | seconds |
| 45s | 15 secs, merged | 14400 S | 28800 S | seconds |
| 1m 3m 5m 10m 15m | 1 / 3 / 5 / 10 / 15 mins | 2 / 5 / 10 / 10 / 20 D | 5 to 60 sessions | minutes |
| 30m | 30 mins | 20 D | 60 sessions | hours |
| 1h | 1 hour | 20 D | 6 M | hours |
| 2h 3h 4h | 2 / 3 / 4 hours | 3 M | 1 Y / 1 Y / 2 Y | hours |
| D, W | 1 day, 1 week | 2 Y, 10 Y | 2 Y, 10 Y | daily |
| M, Q, Y | 1 month (Q and Y merged) | 20 Y | 20 Y | daily |

* Every request stays at a few thousand bars and within IB's step limits (checked live: 1 secs
  refuses more than 2000 S with "invalid step"; 5 secs x 1 D took 15 s). Bars below a minute
  page in session seconds (`'N S'`, which IB counts in session time: a window asked for on a
  weekend, or before the 04:00 open, ends with the last session's bars, so the newest window ends
  at the newest stored bar; a `'1 D'` window would start at today's midnight and stay empty until
  the open); hour bars
  page in months and years. IB fills every bucket of a session (a bucket without trades is a flat
  bar at the previous close without volume) and nothing outside it.
* 45 s is the 15-second series merged into 45-second buckets on the epoch grid (New York midnight,
  04:00, 09:30 and 20:00 are on it); Q and Y are the monthly series merged into calendar quarters
  and years, stamped with their first day. The merged intervals share the cached series.
* 2, 3 and 4-hour bars lie on the UTC grid with a partial first bar at the session open; seconds,
  minutes and 1 hour on New York's (the same epoch grid).
* Pages of bars of 30 seconds or less stop six months back (`HistoryPage.limited`, IB's documented
  limit; this paper account served older ones, but paging that far is not worth IB's 60 requests
  per 10 minutes) and the chart says so. IB's small-bar pacing is kept by the send queue
  (`pacing.ts`); the chart reloads every intraday interval every 60 s (10 of IB's 60 requests per
  10 minutes, beside the 40 pages may use).
* Night session. Since IB's 23x5 hours (December 6, 2026) SMART with `useRTH` 0 answers a US
  stock's whole day, 21:00 the evening before to 20:00 New York (checked live: AAPL 1 hour bars
  21:00–00:00 on 12/07, none at 20:00), so the chart's request is one load. The former `OVERNIGHT`
  venue answers 200 "No security definition". Settling (`lastSettledMs`, `stock`): a stock's
  extended-hours bars are final from 20:30 until 21:00 on weekdays (Friday's until Sunday 21:00),
  live through the night; options and indexes keep 04:00–20:00. A `'N D'` window counts from 00:00
  of its first day, which the bars from 21:00 the evening before cover.
* Indicator alerts load the chart's series (the same request, so a series the chart has shown costs
  no IB request) as `background` requests (`HistoryRequest.background`): they wait behind every
  view's request and page, take one request slot at a time and at most `BACKGROUND_BUDGET` (12) of
  IB's historical requests per 10 minutes, are the first dropped when too many wait, and a view
  asking for the same bars while one waits lifts it to the view's priority (one request answers
  both). A chart load is therefore never delayed by alerts.
* The v3 schema migration moves series to retention classes by bar size and drops the coverage of
  those that now stay longer (hours): the old coverage may claim bars the old 30-day maintenance
  had deleted. Their bars stay and are claimed again on the next load.

In the renderer (`features/chart`), `chartPrefs.ts` keeps the interval (one for all instruments),
the active range and the favorites (toolbar chips) in `localStorage`; preferences saved before
the picker keep their interval (the daily and longer keys stay `1D` … `1Y`). `TimeframeBar.tsx` is
the picker; the toolbar shows the favorites that fit its width (the rest stay in the picker, and
an active interval or range without a chip shows on the "▾" button). A range (`ranges.ts`: 1M →
30m, 3M → 1h, YTD and 1Y → D, 5Y → W, Max → M; 1M and 3M take 1h / 2h and 2h / 4h when the plot
is too narrow for 1.25 px a bar; YTD takes a finer interval in the first weeks of January) loads
its span with pages sized to what is missing (Max until IB's head timestamp; a refused page is
asked again after its wait) and fits the view to it (up to 1,200 bars per screen) until the user
pans or zooms. A series shorter than the screen (at least 30 slots at the automatic zoom, 20 when
zoomed in), such as an option listed days ago, starts at the left edge with the empty slots after
its newest bar (`chartMath.ts → resolveView`). Any view pans past the newest bar into empty future
slots until a tenth of the screen (at least 3 bars) is left to the bars (`futureKeep`), never before
the first bar; at or past the newest bar the view follows new bars and keeps its empty slots
(`ChartView.ahead`; Latest brings the newest bar back to the right edge), and a zoom shows no more of
the future than the view did. The slots' times are projected for the time axis and the crosshair
(`futureTimes`, stamped as IB stamps its bars) from the instrument's IB trading hours
(`tradingCalendar` of contract details' tradingHours in its timeZoneId; an option's liquidHours, as
its bars come in regular hours only): the sessions IB lists for the coming days (lunch breaks,
overnight futures sessions, holidays and short days included), then the usual trading day (the
commonest listed, else the longest; a trading day is the day a session ends on) on Monday to Friday
and on weekend days IB lists sessions on. Intraday bars go on within those sessions on their grid,
each session's first one at its open; daily bars on the trading days, weeks on their last trading
day; without the hours, bar after bar and Monday to Friday.
The price axis fits the bars in view until the user zooms it (a drag or the wheel on the axis,
`zoomPrice`, bounded by the bars' price level) or moves it (a chart drag that starts up or down,
`panPrice`; one that starts sideways stays sideways, so a pan never loses the fit, and once moved
every drag goes both ways). Every bar in view stays whole on the plot: a moved or zoomed range always
holds the fitted one (`buildChart`'s `fit`: the bars in view padded, with the live price and legend
room), so a zoom in stops at the fit and, once zoomed out, a move stops where a bar reaches the top or
the bottom, also after a sideways pan (`keepBarsInRange`); a range back at the fit fits the bars
again (no Auto chip); the Auto chip under the axis, a double-click on the axis or picking a
range (the active one again too: `chartPrefs.rangePick`) fits it again (moving the prices keeps a
range), and a double-click on the chart resets both directions. The time axis zooms the time as
the price axis zooms the prices: the wheel over it (either way it turns: its own listener stops the
plot's sideways pan) or a drag along it (`TIME_DRAG_ZOOM`; right shows fewer, wider bars) zooms
around the pointer, or where the drag started, through `zoomView`; a double-click on it gives back
the automatic span (`span: null`) where the view is. A measure (`chartMath.ts → measurePoint`,
`measureBetween`) is drawn by a drag with Shift held, or by any drag while the ruler beside the bell
is on (ChartView's `measuring`, which turns off once one is drawn or on Esc): its ends are bars, by
time (older bars loaded in front do not move them; a future slot counts as the newest bar), and the
prices at the pointer, so it pans and zooms with the chart. A magnet holds an end to its bar's open,
high, low or close when the pointer is within `SNAP_PX` (8 px, from the plot's px per price unit) of
it, the nearest of them when several are (high and low first on a tie), and records which
(`MeasurePoint.snap`, drawn as a ring rather than a dot); ⌥ held turns it off; it is drawn in px over the plot (a line,
its ends and the box between in the up or down color; nothing over the bars), its figures (the
percent, the change and the bars between: `onMeasure`, `MeasureReadout`) under the ruler button
(ChartView's `RulerButton`: a bubble pointing up at it, out of the flow, so the header does not move; while the ruler is on and
nothing is drawn, "Drag on the chart"), and stays until a click on the chart (a press that never became a
drag), Esc or another series. Between reloads a real-time last price extends the forming bar and starts the next
ones on the interval's grid (`shared/liveBars.ts → advanceLiveBars`, shared with the indicator
alerts, see *Alerts*; `chartMath.ts` re-exports it, and the moving averages come from
`shared/indicators.ts → sma`); the live bars are kept between
quotes until a reload reaches them, nothing is filled across the overnight break (the first bar
starts at the 04:00 open), and delayed quotes (the account's market data type 3 / 4) never touch
intraday bars, and seconds charts show a note. A reload of a seconds window, which slides with
every reload, replaces the chart's bars unless older pages were loaded in front of it. In the
header the watchlist star and the alert bell (`BUTTONS_W`) sit left of the interval chips,
which get what is left beside a title of `MIN_TITLE_W`.

### Quote subscriptions

Components call `useQuoteSubscriptions(owner, contracts, profile)`, which sends the owner's full set
with `setQuoteSubscriptions(owner, subs)` (an empty set releases it; the renderer drops quotes no
owner wants any more). `market/quotes.ts` unions the owners per contract (`subscriptions.ts`), keeps
one `reqMktData` line per contract whose generic tick list is the union of the owners' profiles
(`basic`, `underlying`, `option`, `dividends` and the add-ons below), and cancels lines nobody wants. At most 95 lines are open (IB's
default limit is 100), in the order the contracts were first wanted; the rest carry a "line limit"
error on their quote. Alerts are an owner too (a main-process one, see below). After every
handshake and after 1101, market data type 4 (delayed-frozen fallback) is set and all lines are
requested again. Errors after which IB dropped a line end it; 10197 (competing live session) keeps it
open and is shown on the quote and the connection. Quote changes reach the renderer as `quotes` events
batched every 100 ms: per key the fields that changed since the last batch, or the whole quote for a
key listed in the event's `full` (one the renderer does not hold yet), which replaces its copy. The
main process keeps the renderer's copy of every quote it sends (`sent`), so the two must hold the same
keys: the renderer holds exactly the quotes its owners want (every owner goes through
`state/quoteSubscriptions.ts`, the options risk watcher included), and main sends only those. A reload or
a closed window drops the renderer's owners and copies in main (`QuoteService.resetRenderer`, on
`did-navigate`, `render-process-gone` and `closed`: `rendererReset.ts`; not on `did-start-navigation`,
which also fires for a navigation that `will-navigate` cancels while the same document keeps running).
Should the renderer still get changes for a quote it does not hold, it never makes a quote of them (that
quote would lack its previous close and data type): it asks for the whole quote (`resendQuotes`).

The `dividends` profile adds generic tick 456 to stocks: IB answers with tick 59
("past 12 months, next 12 months, next ex-date, next amount", e.g. `3.64,3.92,20261119,0.98`),
kept as `Quote.dividends` (an empty object for IB's `,,,`: no dividend, which the Positions columns
show as 0). IB sends it only on live
lines; a delayed line (market data type 3 / 4) never gets it. The `underlying` profile of stocks
includes 456 too, so the stock tick lists nest (basic ⊂ dividends ⊂ underlying): a line already
open for a stock is requested again once with the wider tick list and then kept when a page with a
narrower profile takes over (options view ↔ Positions tab). Its historical volatility is the real-time
one, generic tick 411 (tick 58, `Quote.rtHistVol`): IB refuses 104 (tick 23) in a generic tick list,
so `underlying` is `100,101,106,165,318,411,456` for stocks and `100,101,106,165,411` for indices.
IB stops sending tick 58 outside regular hours, so the options desk's HV is computed from the daily
closes instead (`options/vol.ts → realizedVol`), with `rtHistVol ?? histVol` only without them; the demo
sends no tick 23 either.

**Legal generic ticks.** Every list is built from `LEGAL_GENERIC_TICKS` (`subscriptions.ts`): the ids
IB's error 321 names as legal ("Legal ones for (STK) are: …", probed on the paper account, server 193,
October 2026). IB sent the same 30 ids for STK, ETFs, OPT, IND, FUT, FOP, CASH, CRYPTO, CFD, CMDTY,
FUND and an unresolved BOND, so the table only rules out ids illegal everywhere (104, 576, 578); warrants
(not resolved) and combos (not probed) get none. Legal ids Tape never asks for (`NEVER_REQUESTED`): 258
(fundamentals) and 787 (odd-lot quotes), which were seen ending the line; 232 (the same mark as 221);
292, 375, 586, 587 and 619, which describe no holding. A test checks every type × profile × level
against both tables.

**The position mark.** The `mark` profile is a base profile, not an add-on: the type's basic ticks
plus 221 (→ tick 37, IB's mark price) on stocks, futures, forex and crypto
(`subscriptions.ts → MARK_TYPES`, the types the probe saw a mark on; options carry 221 in their basic
list). The Portfolio page wants every position's line with it while it is open (the `portfolio`
owner: the Price column, IB's mark first); bonds, CFDs and warrants get none. As a base profile it
stays at the `core` level (see Error 321), so a column whose add-on IB refuses does not cost the Price
column its mark.

**Add-on profiles** (`shared/quoteProfiles.ts`) are a type's basic ticks plus those of one family of
Positions columns, asked for only while such a column is shown. Their lists name only the types the
probe saw data for (a legal id is not always one IB answers on a type):

| Add-on | Generic ticks (→ tick ids) | Types |
| --- | --- | --- |
| `range` | 165 → 15–20 (13 / 26 / 52-week lows and highs), 21 (average volume) | STK |
| `volatility` | 106 → 24 (30-day IV), 411 → 58 (real-time HV) | STK; FUT 106 only |
| `optionFlow` | 100 → 29 / 30, 101 → 27 / 28, 105 → 87 | STK; FUT 101 only |
| `activity` | 293 / 294 / 295 → 54 / 55 / 56, 595 → 63–65 | STK; FUT 295 only |
| `auction` | 225 → 34, 35, 36, 61 | STK |
| `vwap` | 233 → 48 (RTVolume) | STK |
| `shortSale` | 236 → 46, 89; 499 → 111 | STK |
| `etfNav` | 577 → 96, 614 → 98 / 99, 623 → 97 | STK (the table asks for ETFs only) |
| `futuresOi` | 588 → 86 | FUT |
| `bondFactor` | 460 → 60 | BOND |

RTVolume (tick 48) gives only `Quote.vwap` (its fifth field): the last trade, its size and time and the
volume stay with ticks 4, 5, 45 and 8. The frozen ETF NAV (97) counts only while the line has sent no
live one (96). Bond lines carry their yields with their prices (ticks 50–52, delayed 103 / 104), kept
as sent, zero and negative ones too.

**Error 321.** Should IB still refuse a line's list, it has dropped the request (no cancel, which would
only answer 300), and the line is requested again one level lower: `full` → `core` (without the add-on
profiles; dividends, underlying and the position mark stay) → `none` (no generic tick). A 321 naming
the generic tick list is remembered for the app's run per type and list, so other lines of that type
skip straight to the next level; any other 321 is remembered for that contract. Neither is forgotten
on a reconnect (IB's refusal is not repeated after every 1101), and each is logged once. The quote's
`ticksRefused` (`'addOns'` / `'all'`) says what the line runs without, which the Positions table's
Quote status column shows as 321; it clears once the line holds every tick wanted again (the add-on
columns went). Prices keep coming throughout: only a 321 on a line without generic ticks ends it, as
before.

**A line's generic values never outlive it.** Every new line (a request, a 321 or close re-request, a
resolved retry, a reconnect, a route switch of the primary-exchange fallback) starts without the fields
generic ticks bring (`tickMap.ts → GENERIC_FIELDS`, `clearGenericFields`) and without the bond yields
(the last yield, tick 52, has no delayed tick); only the mark stays, when the new line asks for it too
(options are valued at it, and IB sends it on delayed lines as well). When a line's data type changes
between live (1, 2) and delayed (3, 4), without a re-request, the yields and the generic values IB is not
known to send on delayed lines go (`clearLiveOnlyFields`: dividends, the last RTH trade, …); those the
probe saw on delayed lines stay (`DELAYED_TOO`: the mark, the 165 week ranges and average volume, IV,
open interest, the volume rate), since IB sends some of them only once a line. So a field IB does not
send on the current line (dividends on a delayed one) shows "—", never an older value; values blank for
a moment after each re-request until IB sends them again.

The Level 2 book (`market/depth.ts`), which the order ticket's Book shows, uses one depth line at a
time with 5 rows a side (`depthBook.ts → DEPTH_ROWS`; IB allows 3 lines per account, TWS and other
clients included); the market data check may hold one more for a few seconds
(`DepthService.openLine` / `closeLine`). IB can take 10 s and more to start a depth stream (SPY SMART
depth, seen live: first updates after 6–13 s), and a `cancelMktDepth` that arrives before the stream
has started is ignored: the stream starts anyway, a later cancel answers 310, and the line streams
unheard and holds one of the account's 3 until the session ends. So `depth.ts` cancels a line only once
it has answered (a book update or a 317 reset): a line released before that is cancelled on its first
update, dropped on an error that ended it, and cancelled anyway 60 s after the request
(`CANCEL_CAP_MS`). A 309 for the book while another line of this client is open or being cancelled, or
right after a cancel, is retried once, when those lines are gone.

Main-process owners (`QuoteService.setSubscriptions`: alerts, one `basic` line per instrument of an active
alert, `vwap` for a stock with a turnover alert; the market data check `md-check`) get
lines like any other owner, but a contract only they want is never sent to the renderer; renderer owners
come through `setRendererSubscriptions` (IPC `setQuoteSubscriptions`). `probe()` opens a line
outside the owners (the check's primary-exchange line); probes and fallback side lines count against the
95-line budget like owner lines, and a contract that finds no free line while they are open carries the
line-limit error until they close (closing a probe or a side line reconciles again). Side lines only take
free lines, never a lingering one. A contract that changes from "main-process owners only" to
"published" (a renderer owner joins) is reconciled, which sends its whole quote to the renderer at once.

The previous close (tick 9, delayed 75) is every change's reference, and IB sends it with a request's
first ticks (sometimes before the line's `marketDataType`) and afterwards only when it changes.
`tickMap.ts` takes each line's close, live or delayed (both are the same number, and the quote's data type
may still be the previous line's), and never lets IB's "not available" markers (-1, 0, Double.MAX) erase
the close the same line sent; on a new line they do, so a close a session old is not kept. A line whose
quote streams prices without a close 12 s after the first one (`CLOSE_WAIT_MS`) is cancelled and
requested again with the same contract, which brings the close. Seen live: when a competing live session
(10197) ended, some lines requested during it resumed with prices but never got tick 9. This applies only
to quotes the renderer shows of instruments that have a close (stocks, indices, futures, FX, CFDs; not
options or combos), at most once per contract in 15 min (`CLOSE_RETRY_MS`), doubling while the requests
bring no close (a close starts it over), not while the primary-exchange fallback resolves the contract or
tests another route, and on the exchange line while the fallback serves the quote.

#### Primary-exchange fallback

IB may send an account a stock's SMART (consolidated) quote delayed while the stock's own exchange sends
live data with the same subscriptions (paper account DUP899854, pre-market: AAPL on SMART type 3 by symbol
or conId, with or without `primaryExch`, 10168 with type 1 requested; on NASDAQ type 1; NVDA, MSFT, SPY …
type 1 on SMART). For SMART-routed US dollar stocks `quotes.ts` keeps a route per contract:

```
smart ──delayed (type 3 / 4, 10167, 354, 10168)──▶ side line on the primary exchange
  side: type 1 / 2 ──▶ primary: the side line becomes the quote's line, the SMART line is cancelled,
                       quote.source = { kind: 'primary', exchange }
  side: type 3 / 4, 10167, an error, nothing in 10 s ──▶ stay on SMART; no probe for 30 min, then one
                       if the line is still delayed
primary ──every 10 min; at once when a 10197 episode ends──▶ side line on SMART: type 1 / 2 → back to
                       SMART (exchange line cancelled, source cleared); otherwise next retry in 10 min
primary ──the exchange line turns delayed──▶ side line on SMART: live → back to SMART; delayed → back to
                       SMART anyway (the side line becomes the line); an error or nothing in 10 s → a new
                       SMART line; then no exchange probe for 30 min
handshake (reconnect, 1101) ──▶ every line starts on SMART again
```

A 10197 episode starts only on an owner line (a side line's 10197 is a failed probe) and ends with a live
(not delayed) price on a line that reported it, at most once a minute (`COMPETING_END_MIN_MS`), so a
competing session never makes delayed stocks open side line after side line.

Two things outlive a contract's route, which goes with its line (a stock left for 30 s): the give-up
times (a stock wanted again within its 30 min does not probe its exchange again; they end with a new
session) and the fallback's findings (`QuoteService.fallbacks()`: stocks found SMART delayed and live on
their exchange, kept across reconnects, cleared when the account changes; an entry goes when SMART
answers live or the exchange delayed). The market data check reports the findings.

The primary exchange comes from contract details (`primaryExch`); IB serves market data directly on the
codes it reports (checked live: NASDAQ for AAPL, NYSE for IBM, ARCA for SPY, AMEX for IMO, BATS for CBOE;
`US_PRIMARY_EXCHANGES`). The side line has the line's generic ticks; its ticks are held until it wins and
then applied. A side line lives at most 10 s, so the steady state holds one line per contract; a line
re-requested for new profiles stays on the exchange; lingering lines are not probed. The renderer marks
such quotes by their data type: the chart header and the watchlist row read "Live · NASDAQ" ("Delayed ·
NASDAQ" for delayed data), the order ticket shows "Live · NASDAQ: NASDAQ's own bid/ask, not the
consolidated quote (NBBO)" under its bid / ask, and the tooltips name the stock.

### Market data check

`market/marketCheck.ts` answers "what does this account get?" by asking IB rather than reading the
quotes on screen. A check (`checkMarketData`, or `ctx.marketCheck.run`) holds streaming lines
(`reqMktData` with snapshot and regulatory snapshot off: regulatory snapshots cost money) for a few
seconds:

| Market | Lines | Result |
| --- | --- | --- |
| US stocks | SPY via the `md-check` owner (SMART) and a probe on SPY's primary exchange (ARCA) | SMART's status; live "via" the exchange when only that line is live; the stocks the fallback found SMART delayed and live on their exchange this session (`fallbacks()`, also when their line has gone) |
| US options | an option line a view already holds with an answer, else the SPY call of the first expiration after today with the whole strike nearest SPY's price (chain → contract details) | its status |
| Indices | SPX on CBOE via the owner | its status |
| Level 2 | on *Check now*, and when Settings › Market Data opens without a Level 2 answer for the connected account (only the last result is kept, so also after an account switch): the order ticket's book when it has levels, the book's open line (its first answer) when it has none yet, else one depth line of its own (SPY, SMART depth, 5 rows, `DepthService.openLine`), released when it answers | live on the first update; "via" the exchanges IB's 2152 lists when it lacks others; 309 / 10092 / 354, or no update within 20 s (`DEPTH_TIMEOUT_MS`), no data |

Contracts another owner holds, or whose line lingers, answer at once from their quote (their type or
error; nothing is requested). Otherwise a line's answer is its `marketDataType` (1 live, 2 frozen, 3 / 4
delayed) or its error, watched 1.5 s after the first answer (10197 may follow a type), 4 s after a 354
(with type 4 set IB often serves delayed data on the same line: SPX answered 354 and half a second later
type 3 and 10167); no answer in 8 s is no data. 10197 overrides everything (nothing flows). Tape's own
outcomes carry code −1 and `own`: `timeout`, `lines` (no free line), `closed`, `contract` (no option
found). A session that closes midway fails the check and keeps the previous result.

IB may send the 2152 of a depth request seconds after the first book update (seen live: 12 s after the
request, after the cancel). The depth line is therefore watched on: for a 2152 15 s from the request and
at least 10 s from the first update (`DEPTH_NOTICE_MS`, `DEPTH_LATE_NOTICE_MS`), and after a timeout for
a first update or an error until the depth service's cancel cap. Each later answer patches the stored
result (persisted and pushed again). Until then the account's previous 2152 stands; when none comes it
is dropped. The check's own depth line is released when it answers; the depth service cancels it once
IB has started it (see Quote subscriptions), so a slow start never leaves it streaming.

The Level 2 switch (`settings.features.depth`: the order ticket's Book, docked or floating) is
off by default, since an open book uses one of the depth lines IB allows per user (3 by default,
shared with TWS and other API clients; 309 when none is free) and an exchange-limited book (IEX only) can
mislead. `features.depthSetByUser` records that the user set it in Settings › Market Data
(`logic.ts → depthSwitchPatch`); until then the final Level 2 answer of a check turns it on when it is a
full book (live with no code at all, `shared/depthPermissions.ts → isFullBook`,
`marketCheck.ts → turnsDepthOn`). Since nothing turns the switch off by itself, the answer has to be
final: a book without a 2152 is watched on for one until 60 s after the request and at least 30 s after
the first update (`DEPTH_FINAL_MS`, `DEPTH_FINAL_AFTER_UPDATE_MS`, well past the window above) and is
stored `unconfirmed` meanwhile; a 2152 then still patches the result and keeps the switch off. Only a
2152 counts as a partial book: other 21xx notices on the line neither end the watch nor stand for a full
book. When the watch is over (`DepthAnswer.settled`) the switch follows only the latest Level 2 check, and
only while its answer is still the one shown (a check without Level 2 keeps it; a newer Level 2 check
replaces it). A session that closes, or IB dropping the market data requests (1101: the connection fires
ready again), before the watch is over decides nothing and leaves the answer `unconfirmed`, as do the order
ticket's book (whose 2152 its next update clears) and demo. Settings saved before `depthSetByUser` existed
count Level 2 on as the user's choice (`storeSchema.ts → loadSettings`; it was off by default) and lose
the removed `features.options` / `features.flow` (the Options view is always there; option quotes work
delayed without OPRA).

The result (`MarketDataCheck`: account, client id, trigger, per market status, both probes, codes and
messages, the time) is kept in main, persisted in `kv` (`mdcheck` / `last`, not cleared with the market
data cache) and pushed as `marketDataCheck` events (`running`, and `depth` while a check with Level 2
runs; snapshot field `marketDataCheck`). A
check without Level 2 keeps the previous Level 2 answer of the same account. Concurrent calls join the
running check; a request with Level 2 during one without runs right after it. A quiet check (no Level 2)
runs 8 s after every handshake unless one ran for the account in the last 5 minutes.
`checkMarketData` is refused while locked (`LOCK_POLICY`: a user action that sends requests).

Settings › Market data (`MarketDataSection.tsx`, `logic.ts → rowState / checkAttention / autoCheckPlan`)
is a status view: Tape always asks for type 4, so there is nothing to set. Each market (US stocks, US
options, indices) shows a tag and a short note (`rowState`): LIVE, "LIVE · NASDAQ" when only the
exchange is live, frozen as LIVE with "Market closed", DELAYED with "15–20 min delay" (type 4: "Market
closed"), NO DATA with "Not subscribed" (354 / 10089 / 10090 / 10091 / 10167 / 10168 / 10186), Tape's own
outcomes as "—" with "No answer from IB", "No free line" or "Not tested"; without a check, the quotes of
this session. Delayed and unsubscribed markets are normal and drawn muted (`tagColors`); red is only for
a competing session (10197 on the connection, or on a market's line in the check: `rowState`), and while a
row shows it a panel says to log out of the other session (`checkAttention`, from the rows, so a Level 2
answer a competing session spoiled earlier raises nothing above live rows). Under the rows come at most two hints (`checkAttention`): a
paper account on which nothing is live (share the live account's market data, which takes up to a day)
and no free market data line. The diagnostics are on demand: a row's tooltip says what its note means,
then IB's answer on each line (instrument, exchange, `marketDataType`, code and message), the stocks the
fallback serves from their exchange and when it was checked; the *Technical details* disclosure lists the
request type, every line's answer, the connection's issue, the API acknowledgement tip when a market is
delayed or not subscribed, and the quote field sources. Level 2 is only in its switch row (sub-section
"Market Depth"): next to the check's tag (whose tooltip names the exchanges a 2152 lacks),
`logic.ts → depthNote` says what the check found: the books of some exchanges only, no free depth line,
no book (a subscription answer, or none at all), a book not confirmed yet, turned on by this check or an
earlier one, a full book, or, not checked, the subscription Level 2 needs. The section starts checks by
itself (`autoCheckPlan`, with the stale rule of `checkNeeded`), when it opens, on connecting, when a
competing session ends and when a check brings a new result: a quiet one when the result is older than
5 minutes or belongs to another account, one with Level 2 when the connected account has no Level 2 answer
(only the last result is kept, so again after an account switch), only a competing session's, or an
`unconfirmed` one older than 2 minutes (`DEPTH_WATCH_MS`: its watch was cut short; a test that timed out
is an answer, *Check now* tests again), and one after a competing session ends when the result shows
10197 for a market (once per result); none while the connection reports 10197. While a quiet check runs it
asks for Level 2 when that needs a test (main runs it right after); a check that fails is not retried.
*Check now* includes Level 2. While not connected the last result stays, muted, with "not connected".

### Corporate events

`getEarnings(underlyings)` (`market/corporateEvents.ts`) answers with the holdings' next earnings
dates. Wall Street Horizon comes first: `reqWshMetaData` once per connection (IB wants it first),
then one `reqWshEventData` per conId from today to 90 days ahead, one at a time, cached per conId
for the New York day and the connection (a 1101 keeps the cache). Option-only underlyings are
resolved to their conId first. IB documents the event JSON only by example and the paper account
cannot receive any, so `parseWshEarnings` reads it defensively (an array, `{ events }` or arrays
keyed by event type; earnings types `wshe_ed` / `earnings`; yyyy-mm-dd or yyyyMMdd dates; before /
after the session); an answer it cannot read is logged once. Dividends do not come from WSH but from
the dividend tick above.

Without the WSH subscription IB refuses with 10276 "News feed is not allowed" (the paper account) or
10277. The refusal is remembered for the connection and the New York day, so WSH is asked again on
the next connection or day. The stocks then go to IB's market scanner (`market/earningsScanner.ts`);
a refusal of one event request keeps the events WSH already gave and sends that stock and the rest
there. A meta data failure other than a refusal (a timeout, 10279) answers `unavailable`. WSH
answers stay in use for the rest of the day after a later refusal, option-only underlyings too
(by the conId resolved for their contract key).

The scanner fallback. `SCAN_nextEarningsDateTime_ASC` on `STK` / `STK.US.MAJOR` with the filter
`nextEarningsDateTimeAbove=X;nextEarningsDateTimeBelow=Y;` works without WSH. X and Y are epoch
seconds, inclusive, always both sent (without them stocks that report no earnings are listed too).
The rows carry no date, so the date is inferred: a stock listed for a window reports in it. Windows
are New York wall time (`nyWallToEpochMs`, midnight to midnight, so 23- and 25-hour days are right).
A scan answers at most 50 rows, soonest first: a stock in a cut answer is in the window for sure,
its absence proves nothing. 165 says whether an answer was cut ("50 out of 435 items retrieved");
without a 165, 50 rows count as cut. Each scan is narrowed to the stock's price, ± 3 % around the
lowest and highest of its quote's last, close, mark and last RTH trade and its position's market
price (Tape knows no market cap), read when the scan is sent (a search may wait minutes for its
turn). A cut answer without the stock is asked again at ± 1.5 %, then ± 0.75 %, and the narrower
band stays for the rest of that stock's search. A window still cut is split, and a cut single day
gives no date rather than a wrong one.

The search per stock (`searchEarnings`): bisection, earliest first, over today .. today + 120 New
York days (1 + 7 scans; a half known from the other costs none; nothing within 120 days: no
earnings). Then 16:00:00 ET exactly (IB's stamp for after the close: `amc`, 9 scans in all), then
09:30:00 exactly (before the open: `bmo`, 10), then 00:00:00 exactly (a date without a time, which
TWS shows without one: the date only, 11). Otherwise the whole day is checked once more (a day the
stock is not listed for, its price having left the band, gives no date), then the half-hour slot
(6 scans) and its first minute: `minutes` when the release is exactly there (CAT 08:30), else the
slot's side of the session (before 09:30 `bmo`, from 16:00 `amc`, else `dmh`); about 19 scans. A
stock's search stops after 24 scans: the date without a time once the day was confirmed, else no
date. IB marks no date confirmed, so every scanner event carries `estimated: true`; the Positions
tab shows it like a WSH date and names the source in the chip's and the cell's tooltip.

Searches run in the background, at most 3 at a time with one scan each, so at most 3 scans are open
(IB allows 10). Every scan is cancelled however it ends: rows, an IB error, the 10 s timeout
(counted from the write) or an abort (`ibRequest`'s `cancelWhenDone`), not after the connection
closed; late rows and IB's 162 acknowledgement find no listener, and request ids are never reused.
Typical cost for 40 holdings is about 400 scans (960 at worst): about 75 s at about 0.55 s per scan
three at a time, about 5.5 requests and 5.5 cancels per second (of the 45 sent at most), once per
New York day per connection plus new holdings. ETFs (`ContractInfo.stockType`) and non-USD stocks
cost no scans. A stock without any price waits up to 10 s for a quote (the Positions tab's
`positions-div` line), else, like a timeout or another IB error, it is tried again after 5 minutes. Results, none
and unknown too, are kept per stock for the New York day and dropped when the connection closes;
a none or unknown reached with a narrowed band (the stock's price may have moved away from Tape's)
is asked once more after 5 minutes before it holds for the day. 162 (other than pacing or a limit)
or 321 means IB refuses the scanner itself: no more scans on this connection that day.

`getEarnings` never waits for the scanner: it answers with what is known and `pending: true` while
searches run (the Positions tab asks again every 3 s), and `retryInMs` while a stock waits to be
tried again (the Positions tab asks again then). The answer has a status: `ok` (with `source: 'wsh'`, or
`'scanner'` when some stocks went to the scanner; `partial` when some of those are not US dollar
stocks, which the scanner cannot look up: the note then says US stocks only), `unsubscribed` (IB
refused WSH and the scanner, or only stocks the scanner does not cover are left) or `unavailable`
(not connected, a timeout or another error). Demo mode answers from the simulator, as scanner
estimates.

### Alerts

Alerts run in the main process (`market/alerts.ts`), so they keep firing while the window is closed
(macOS) or Tape is locked, but only while Tape runs and is connected to TWS / IB Gateway (or the demo
feed runs): nothing is evaluated on IB's or anyone's servers. The pure parts: `alertEval.ts` (measuring a
rule, re-arming, frequency, notification texts), `alertWindow.ts` (3 / 5-minute price windows),
`alertBars.ts` (indicator bars), and in `src/shared` `alerts.ts` (vocabulary, limits, which rules fit
which instrument, main's refusal messages), `indicators.ts`, `indicatorSignal.ts` (the two lines a
signal compares, read at the bars a cross is tested on), `liveBars.ts` and `sessionQuote.ts` (shared
with the chart and the alert dialog). The renderer's side is under *Renderer › Alerts*.

**Model** (`PriceAlert` in `alerts.json`). A `rule` (`AlertRule`), a `frequency`, US stock `sessions`, a
`note` (at most `NOTE_MAX` = 20 code points, trimmed), `active`, `createdAt`, `updatedAt` (the user's last
change of the trigger or of on / off; a note-only edit does not count), `lastTriggeredAt` and
`lastValue` (the value measured at the last trigger). Rules:

| Rule | Measures | Met when | Data |
| --- | --- | --- | --- |
| `priceAbove` / `priceBelow` | last, else the bid / ask midpoint (`tickMap.ts → lastOrMid`) | ≥ / ≤ value | live or delayed |
| `dayRise` / `dayFall` | change on the day in %, against `shared/sessionQuote.ts → liveChangeRef` | ≥ pct / ≤ −pct | live or delayed |
| `windowRise` / `windowFall` (3 or 5 min) | change against the price N minutes ago | ≥ pct / ≤ −pct | live |
| `volumeAbove` | IB's day volume (tick 8; shares, contracts for options; extended hours included, a new day from IB's 20:00 roll) | ≥ shares | live |
| `turnoverAbove` | ≈ volume × the day's VWAP (RTVolume, generic 233: the `vwap` line profile; stocks only) | ≥ amount | live |
| `bidAbove` / `askBelow` | bid / ask (an ask of 0 or none is no offer) | ≥ / ≤ value | live |
| `bidSizeAbove` / `askSizeAbove` | bid / ask size | ≥ shares | live |
| `indicator` | MA, EMA, MACD, KDJ, RSI or BOLL signal on an interval (below) | a cross | live |
| `halt` | IB's halt code (tick 49 / 90) | halted (1 or 2) / back to 0 after a halt | live |
| `news` | headlines of the stock from IB's API news (`providers`: codes, at least one; see *News* below) | a headline no earlier check listed | — |

`shared/alerts.ts → ruleFitProblem` says which rules an instrument cannot have (no volume for FX,
indices and combos; turnover and news for stocks only; halts for stocks, options and warrants; no bid /
ask on indices; no sizes on indices and combos; no indicator bars for combos); main refuses them.

`storeSchema.ts → sanitizeAlerts` reads both shapes and writes the current one. A Tape 0.12 alert
(`condition`, `price`, `repeat`) becomes `priceAbove` / `priceBelow` with frequency `always` (repeat) or
`once`; loading alone does not rewrite the file. Price rules are written with those three fields too, so
a downgrade keeps them. A rule or frequency this version does not know (a newer Tape's, or parameters it
cannot read) is kept as written, including on / off, and marked `unsupported`: never evaluated, listed
(as off), deletable, never dropped, and written back unchanged, so the newer Tape still runs it. Limits
(`alertLimitProblem`, enforced by main, mirrored by the dialog): at most `MAX_ALERTS_PER_TYPE` (10)
alerts of one rule type per instrument, `MAX_ALERTS` (200) in all, and active indicator alerts on at most
`MAX_INDICATOR_SERIES` (20) instrument + interval pairs.

**Changes.** The renderer never sends the list: `upsertPriceAlert(alert)` (create, or edit by id),
`setPriceAlertsActive(ids, active)` and `deletePriceAlerts(ids)` are applied by main to its own list,
which goes back as a `priceAlerts` event. Main is the only writer of `active`, `lastTriggeredAt` and
`lastValue`: an edit keeps the alert on or off, its creation time and its last trigger (a stale copy can
neither turn a spent alert back on nor undo a trigger); changing the rule, frequency or sessions, a
resume or a new alert arms it again, and a condition already met then fires at once. Upserts are checked
(`sanitizeAlertInput`: a valid alert of a known type only), and refused when the rule does not fit or a
limit is reached (English messages; the dialog says it first). A news alert is not refused for
providers the login lacks (it may be edited offline); its status says so. The three changes are
refused while locked; `getAlertStatuses` is not.

**Evaluation.** Price, day-change, volume, turnover, bid / ask, size and halt rules are evaluated on
every quote of their instrument (`QuoteService.onQuote`); 3 / 5-minute rules on every quote and every
second, indicator rules every second (a 1 s timer that runs only while such alerts are on). What may
fire:

* Fresh data only. After a (re)connect, or after an error on the line (the line limit, a competing
  session), a quote counts `SETTLE_MS` (1 s) after its first tick, the time IB takes to send the line's
  current values: the values a quote kept from before never fire anything. While not connected nothing
  is evaluated.
* By market data type: window, volume, turnover, bid / ask, size, indicator and halt rules on live data
  (type 1) only (a 15-minute-old window, size or bar means nothing); price and day-change rules on
  delayed data (3) too, their notifications marked "Delayed 15 min"; nothing on frozen data (2, 4) or
  before IB reported the type.
* Sessions: a US stock's alert (`usesAlertSessions`: STK in USD; not a news alert, `ruleUsesSessions`) fires only within its `sessions`
  (`pre`, `regular`, `post`, `overnight`; default the first three, as moomoo), from
  `shared/session.ts → usStockSession` (`usEquitySession` plus the night, 20:00–04:00 New York:
  IB's Early hour, then the exchanges' night session; Sunday from 18:00 to Thursday nights; holidays
  and half days from the contract's liquid hours). Outside them
  nothing fires but re-arming goes on. An on-close indicator cross counts in the session of the bar it
  closes, not when it is read: daily and weekly bars are regular-session bars, an intraday bar belongs
  to the session of its last second (so the bar ending at 16:00 fires at the close for a Regular-only
  alert, and a pre-market bar ending at 09:30 does not). Other instruments are always in session.
* Day change: in the pre-market and the regular session against the previous close; after the close
  (post-market, overnight) against today's close (the last regular-hours trade, tick 57), worded "after
  hours" — the reference the chart header shows (`liveChangeRef`, also used by `sessionQuote`). Without
  today's close (delayed lines) the previous close.
* Frequency (`alertEval.ts → gate`): `once` fires once, then main turns the alert off (its line goes);
  `daily` at most once per New York trading day (`shared/session.ts → tradingDay`: the New York date,
  the next one from 20:00, IB's day roll), so neither the user's local midnight (noon in New York for a
  user in China) nor New York midnight inside the overnight session starts a new day; `always` every
  time the condition is met again after it went back by a band (prices `REARM_BAND` 0.05 % and at
  least a tick, percents max(0.2, 10 % of the threshold) points, sizes below 80 %, volume and turnover
  only at IB's day roll, RSI levels 2 and KDJ levels 5 points, line crosses the opposite relation) and
  at least `COOLDOWN_MS` (60 s; a window rule: its 3 or 5 minutes) after the last fire. After a restart
  an always-on alert that fired waits for its condition to go back, and a daily one that fired on this
  trading day stays quiet (unless the user changed it since: `updatedAt`).

**News** (`market/news.ts`, `ctx.news`). The login's API news providers are asked once per session
(`reqNewsProviders` when the connection is ready; a plain reconnect keeps them, a new session asks again;
IB answers without a request id, so one request is outstanding, with a 10 s timeout and a retry a minute
later); `getNewsProviders()` (allowed while locked: read-only) gives them to the dialog. IB includes
Briefing.com General Market Columns (BRFG), Briefing.com Analyst Actions (BRFUPDN) and Dow Jones
Newsletters (DJNL) with every login by default (`FREE_NEWS_PROVIDERS`); others are paid API subscriptions. These are
analyst actions, market columns and newsletters, not company filings, hence *New headline* rather than
moomoo's *Announcement*. News alerts need no quote line: `alerts.ts` hands `ctx.news.watch()` each stock
with the union of its alerts' codes, and the service checks each one with `reqHistoricalNews(conId,
codes the login has, '', '', 10)`: one check at a time, at least 2 s apart, each stock every
`NEWS_POLL_MS` (5 minutes) after its last check (so they spread out), 5 s after a (re)connect, in the
send queue's market data lane; a stock that is new, wants a new provider, or whose alert was just armed is
checked first (`pollSoon`). A headline is new when its article id was not in an earlier answer of this
app run; a provider's first answer only records what it lists, and one more than an hour older than the
newest seen from its provider is not new (an old one back in the latest). IB does not document the time
zone of headline times, so they are only compared with each other; IB's metadata prefix
("{A:800015:L:en:K:n/a:C:0.97}") is dropped. Checks are numbered as they are sent
(`NewsService.sequence`); an alert records the number of the first check after it was armed (created,
edited, resumed, loaded at launch) and only fires on answers whose previous check was at or after it, so
the first answer after arming only marks where it starts and nothing from before is announced (arming
asks for that check at once). Nothing is persisted: headlines published while Tape was not running are
not announced; those published during a disconnect are, at the next check, for an alert whose first
check was answered before the disconnect. An alert armed while offline (or loaded at launch before Tape
first connects) starts at the first check after the connection is ready, so earlier headlines are not
announced: headline times cannot be compared with the arming time, because IB does not document their
time zone. Frequency as for other rules,
with every check that finds headlines of the alert's providers an event: no cooldown, always re-armed.
Sessions do not apply. Statuses: `offline`; `waiting` with reason `newsProviders` (being asked) or `news`
(its first check); `noData` with `noProviders` (none of its providers on this login) or `newsError` (IB's
refusal or the timeout of the last check, `message`, e.g. 10276 "News feed is not allowed"); then `ok` /
`triggered` with `checkedAt` and the newest `headline` of its providers. The demo feed has the three free
providers and a simulated "[Demo]" headline per stock every 10 minutes.

Windows (`alertWindow.ts`): one per instrument with a window alert, a sample per second (that second's
last live price) kept for 6 minutes. The change over N minutes is against the newest sample at or before
N minutes ago (moomoo's definition: the price then, not the window's low or high), and only once the
window has been continuous that long: it starts over on a disconnect, a line error and any quote that
is not live. The status says how long until it is ready.

**Indicators** (`alertBars.ts`, `shared/indicators.ts`). One feed per instrument and interval (1m 5m
15m 30m 1h D W), shared by the alerts on it and dropped with the last one. It loads the chart's request
(`outsideRth` for intraday intervals) as a `background` history request (see *Historical bars*), so the
alert and the chart see the same bars; between loads live quotes extend the forming bar and start the
next on the interval's grid (`shared/liveBars.ts → advanceLiveBars`, as on the chart; delayed or frozen
quotes never touch intraday bars). Reloads: when the connection is ready again (3 s apart), every 30
to 60 minutes per intraday feed (spread out, which also corrects highs and lows built from quotes), an
intraday feed as soon as live quotes come back after delayed or frozen ones (those dropped its live
bars, and the stored ones may be further behind than live prices bridge, a few bars), daily and weekly
feeds at 09:31 and, `fresh`, 16:05 New York; a failed load is retried after a minute, doubling to 30
minutes. Indicators are read over the last max(3 × the bars a rule needs, 250) bars, once a second at
most, cached while the bars are unchanged. `on: 'close'` compares the two newest
closed bars (it fires when a bar closes; a daily bar closes at the end of the regular session, a US
stock's weekly bar at the regular close of its week's last trading day, Friday or the day before a
Friday holiday: `shared/liveBars.ts → alertBarForming`, `shared/session.ts → usWeekClosed`), `'live'`
the forming bar with the last closed one; either fires at most once per bar, never on the bar that was
the newest closed one when the alert was armed (a cross from before it existed), and needs live data.
A cross: up = a − b at or below 0 on the older bar and above 0 on the newer (golden cross for two lines),
down mirrored; a and b are two lines, the close and a line or band, or a line and a level. Formulas
follow the Futu / TDX conventions moomoo shows:

| Indicator | Formula |
| --- | --- |
| MA | arithmetic mean of the last n closes (`sma`, also the chart's moving averages) |
| EMA | α = 2 / (n + 1), seeded with the first close |
| MACD | DIF = EMA(fast) − EMA(slow), DEA = EMA(DIF, signal), MACD = 2 × (DIF − DEA); defaults 12 / 26 / 9 |
| KDJ | RSV = (C − LLV(L, n)) / (HHV(H, n) − LLV(L, n)) × 100, K = ((m1 − 1)K′ + RSV) / m1, D = ((m2 − 1)D′ + K) / m2, both from 50, J = 3K − 2D; a bar with no n-bar range keeps K and D; defaults 9 / 3 / 3 |
| RSI | Wilder smoothing as TDX writes it: SMA(max(Δ, 0), n, 1) / SMA(\|Δ\|, n, 1) × 100, from the second close |
| BOLL | MID = MA(n), UPPER / LOWER = MID ± k × σ with the population σ (Bollinger's; TDX uses the sample σ, so its bands are slightly wider); defaults 20 / 2 |

Values can still differ a little from moomoo's: intraday bars include extended hours, and live highs and
lows come from quotes until the next reload. Periods go up to `MAX_INDICATOR_PERIOD` (250); an interval
whose window holds fewer bars (1h: 20 days) gives "too few bars".

**Statuses** (`AlertStatus`, not persisted): `ok`, `triggered` (a spent `once`, a `daily` that fired
this trading day), `paused`, `unsupported` (`reason` newerVersion), `offline`, `noLine`
(the line limit), `noData` (IB's error on the line, the bars could not be loaded, too few bars, over the
series limit; a news alert without providers or refused by IB), `outOfSession`, `frozen`, `delayed`
(`needsLive`: a rule that waits for live data), and `waiting` (no quote yet, the window filling with
`readyIn`, the bars loading, nothing to measure yet: no previous close, no VWAP; a news alert's providers
or first check). Each carries the measured `value` (and an indicator's lines in `detail`,
`afterHours` for a day change after the close). An `alertStatuses` event is sent (at most every 200 ms)
when a state, reason or message changes; `getAlertStatuses()` recomputes them with the current values,
for views that show those (poll while open).

**Notifications** (kind `price`, so Settings › Notifications › system notifications for alerts
apply; a click opens the chart). Title what happened ("NVDA fell below 120.00", "NVDA is up more than
5% today (+5.32%)", "NVDA MACD golden cross · 15m"), body the price and its change on the day, "Delayed
15 min" when delayed and the note, in both languages (`alertTexts`; zh counts in 万 / 亿,
`format.ts → compactMyriad`; thresholds the user set are written exactly, `format.ts → exactCompact`:
"volume above 1.25M", never a rounded 1.3M; dollar amounts carry $ in zh too). A news alert's (`newsTexts`): "NVDA: new headline — <the newest>" / "NVDA
新闻：<…>", body its provider ("Source: Briefing.com Analyst Actions" / "来源：…"), how many more came
with it in that check ("2 more new headlines") and the note. At most `STORM_MAX` (20) alert notifications a minute: the rest are folded
into one ("5 more alerts triggered", the first titles) when the minute is over. An alert whose
instrument gets no market data line (alert lines are background, the first to go when the 95 run out)
shows `noLine`, and the first time in an app run a `sys` notice says so ("Alert on NVDA is not being
watched"), once per alert.

### API log

Every frame is recorded raw in a ring of the newest 20,000 (`ib/apiLog.ts`) and, when enabled,
appended to `api-YYYYMMDD.log` (local day) in the logs folder; entries are decoded only when read.
Live `apiLog` events are sent only while a view streams them (`STREAM_BY_DEFAULT = false`):

1. A view (Settings › Logs, the Connection mini log) mounts and `useApiLogStream` calls
   `setApiLogStreaming(true)`, then `getApiLog()` once that has resolved.
2. Batches (every 250 ms) carry every frame recorded after streaming started, so they can overlap
   the loaded entries; the renderer keeps entries by `seq` (`bridge.ts → appendLog`,
   `withLoadedLog`), so nothing is missed or duplicated.
3. Each batch carries `logFilePath`, today's file, so the view follows the date change at midnight;
   a stream start sends one even without frames.
4. Streaming is tracked per renderer (`createLogViewers`, keyed by webContents): the last view to
   unmount turns it off, and a reload (`did-start-loading`) or a destroyed window ends it too.

Retention (`settings.apiLog.keepDays`, `apiLogFiles.ts → expiredLogFiles`) is applied at launch and as
soon as the setting changes. Settings › Logs therefore asks before a shorter one
(`settings/logic.ts → changeRetention`): `apiLogExpiring(keepDays)` (refused while locked) answers how
many files and bytes it would delete, and the confirmation names them; nothing to delete, or a longer
retention, saves at once. Turning *Also write to log file* off is confirmed too; the writer then flushes
the lines recorded so far instead of dropping them.

### Appearance

`appearance.ts` sets `nativeTheme.themeSource` from `settings.appearance.theme`. Whenever the resolved
theme changes (`sync()`: the setting, or the OS appearance while on "system"; once at ready), it swaps
the Dock icon (macOS `app.dock.setIcon`, `icon-<theme>.png`), the window icon (Windows / Linux) and the
window backgrounds.

On macOS, packaged, the bundle's own icon follows too (`finderIcon.ts`): the icon Finder, the
Applications folder and the Dock tile of a Tape that is not running draw by path. A signed bundle's
icon cannot be switched, so, like Arc, Tape uses a Finder custom icon: `NSWorkspace
setIcon:forFile:options:` writes `Tape.app/Icon\r` (empty, the icns in its resource fork) and sets
kHasCustomIcon (0x0400) in the bundle's `com.apple.FinderInfo`; with nil it deletes both. Dark sets
`resources/icons/icon-dark.icns` (iconutil, so small sizes are rendered, not scaled down from 1024 px);
light removes the custom icon, since `build/icon.icns` is light.

* No native module: `/usr/bin/osascript -l JavaScript -e SET_ICON_JXA <app> [<icns>]` via `execFile`
  (no shell). The paths reach the script's `run(argv)`, never its text. JXA's nil is `$()` (`null`
  bridges to NSNull and throws). 15 s timeout; `ok` on stdout is success (about 60–120 ms). A failure
  is reported with osascript's output, not the error's message, which holds the whole command line.
* `sync()` calls `want(dark)`. The first update waits 3 s after start; updates run one at a time and
  coalesce, so a burst of switches applies only the last theme. `finderIconOp(dark, Icon\r exists)`:
  light removes only when `Icon\r` exists, so the usual light start never runs osascript; dark always
  sets, which the controller does once per session and at each switch to dark. `Icon\r` alone does
  not prove the dark icon is shown: it can outlive the icns in its resource fork and the flag
  (`xattr -cr` leaves it bare; so do half of the undo and a set stopped by the timeout), and setting
  again is idempotent. Any custom icon on the bundle counts as Tape's: one set with Get Info is
  replaced at the next dark set and removed by light. A flag left without `Icon\r` (only `Icon\r`
  deleted by hand) is not detected, since Node cannot read the xattr without a process; Finder
  already shows the light icon then, `--strict` keeps failing until the next dark-to-light switch.
* `finderIconSkipReason` returns a reason (logged once) and nothing is written when not packaged, in
  a second instance, translocated (`/AppTranslocation/`), or outside `/Applications` and
  `~/Applications` (the DMG under `/Volumes`, a build folder, Downloads and other protected folders).
  `access(W_OK)` is checked at the first write (EACCES, or EROFS on a read-only volume). That, or the
  first failed write, is logged once and ends updates for the session; the app behaves as it did
  without the feature.
* Only the bundle root changes: `codesign --verify --deep` still passes and Tape launches, while
  `--strict` reports Finder-info detritus while dark (as on Arc). The icon only changes while Tape
  runs; an update installs a new, light bundle until the next sync.

### Lock screen (`src/main/lock`)

Main is the only authority on whether Tape is locked; the renderer draws `LockState` (snapshot field
`lock`, then `lock` events) and asks to unlock.

* `service.ts` — `createLockService`: `locked` starts true whenever a PIN exists, so a relaunch does not
  bypass the lock. PIN checks are serialized. `verifyPin` / `verifyBiometrics` hand out a single-use token
  (5 minutes) that `setPin` (once a PIN exists) and `removePin` require; biometrics only count (to unlock or
  to change the PIN) when *Unlock with* is Touch ID / Windows Hello. The wrong-PIN counter is applied in
  memory first and persisted best-effort (a disk that cannot be written neither disables the backoff nor
  blocks the right PIN), and each wait also has a monotonic deadline (`performance.now`), so moving the
  system clock forward does not end it.
* `settingsGuard.ts` — while a PIN exists, `updateSettings` refuses a lock patch that weakens the lock
  (`@shared/lock → loosensLock`: a longer auto-lock or Never, Touch ID / Windows Hello where *PIN only*
  was set); `updateLockSettings(lock, token)` applies it with a token from `verifyPin` (`authorize`
  takes PIN tokens only, so biometrics cannot turn themselves on). Changes that tighten the lock need
  nothing. The renderer asks for the PIN with the PIN dialog's `verify` mode (`PrivacySection.tsx →
  changeLock`). It guards against a change made in passing, not against the user account, which can
  edit `settings.json`.
* `pin.ts` / `lockFile.ts` — the PIN rule is shared (`@shared/lock`: 6 code points after NFC, no whitespace or
  control characters). `userData/lock.json` (mode 0600, written atomically and synchronously) holds the
  scrypt record (random 16-byte salt, N 2^15, r 8, p 1; compared with `timingSafeEqual`), the count of
  consecutive wrong PINs and the next allowed time: 5 free attempts, then 30 s doubling to 15 minutes. It is
  never part of Settings and never reaches the renderer; a retry time is capped at now + 15 min, so a clock
  set back cannot lock the user out longer. Reading fails closed: only a missing file or `"pin": null` means
  "no PIN". A file that cannot be read (after a few retries for EBUSY / EPERM …), is not JSON or holds an
  unknown record is `unreadable`: Tape starts locked, every check answers `pinUnreadable` (the lock screen
  points to Forgot PIN, which deletes the file), the file is re-read on each attempt and never overwritten.
* `idle.ts` — every 15 s, locks when `powerMonitor.getSystemIdleTime()` (system-wide input) reaches the
  configured minutes (`settings.lock`). A tick that comes late (the machine slept; the wake-up key press
  resets the system idle time) adds the gap to the idle time seen at the previous tick; `suspend` /
  `resume` run a check too. Nothing happens without a PIN.
* `biometrics.ts` picks the provider (`types.ts → BiometricProvider`): `touchId.ts`
  (`systemPreferences.canPromptTouchID` / `promptTouchID`), `windowsHello.ts`, none on Linux, or a fake one
  from `TAPE_FAKE_BIOMETRICS` in development. Availability starts as `checking` and is asked when Settings
  opens, and — only with a PIN and *Unlock with* biometrics, since Windows Hello's check starts a PowerShell
  helper — at launch, on resume, on lock and when the lock screen opens; `prepare()` (the warm helper) also
  runs only then. An answer that arrives after the provider was disposed (unlocked with the PIN) is dropped. The prompt only opens on an explicit click; every rejection is "not verified", never
  "Incorrect PIN".
* While locked: `ipcDispatch.ts` refuses every method whose `LOCK_POLICY` (`src/shared/ipc.ts`, one entry
  per method, so new methods must be classified) is `deny` with `LOCKED_MESSAGE`. Allowed: the snapshot,
  data feeds that mounted views keep using (quotes, depth, history, contract info, option chains,
  earnings, executions refresh), the cache size poll, API log streaming, `notify` (the option risk watcher) and the lock methods. The order
  service checks the lock again before sending (also after its contract lookup). The menu disables its
  custom items except *Lock Tape*; notification clicks only show the window; on Windows / Linux the
  caption buttons take the lock screen's background (`Appearance.setLocked`; restored ~1.1 s after the
  unlock, when the renderer's animation has played). Handlers that wait for the user (the API log's save
  dialog) check the lock again afterwards. Scripted captures (`devCapture.ts`) never run in a packaged app. IB stays connected; alerts
  keep running in main, and their OS notifications say only what happened (see *Notifications,
  do-not-disturb and the lock*). Settings › Privacy & Security (with a PIN) and the Reset dialog say that
  the lock does not stop trading through the logged-in IB Gateway.
* Renderer: `features/lock/LockScreen.tsx` sits above everything (z-index 40) while the app under it is
  `inert`; `state/lockActions.ts` closes dialogs, the bell, popovers and drops a pending order review when
  locking, and collapses floating panels to their bars (they stay collapsed after the unlock); a capture key listener (`features/lock/actions.ts → installLockKeyGuard`) keeps every shortcut
  from running and sends typed keys to the PIN input. The store's `unlocking` keeps the screen up while the
  unlock animation plays after main has already unlocked.
* Sounds (`features/lock/clack.ts`, Web Audio, no audio file): each is two hits of band-passed noise over a
  falling sine. `UNLOCK_HITS` is 3200 Hz (30 ms), then 1900 Hz (50 ms) 75 ms after the start, played by
  the lock screen as its success animation starts (`unlockTimeline().sound`). `LOCK_HITS = reversed(UNLOCK_HITS)`
  mirrors it in time: the same two hits with the same 45 ms gap, 1900 Hz first. `applyLockState` plays it
  when a `lock` event turns `locked` from false to true, so every lock path sounds (the lock button / ⌘L /
  *Lock Tape* through `lock()`, the idle auto-lock and its suspend / resume check, a new PIN with
  `lockAfter`, a lock during the unlock animation); a repeated locked state does not, and neither does
  starting locked (the snapshot sets `lock` directly). Both follow `settings.lock.sound` (*Lock sound* in
  Privacy & Security).

**Forgot PIN → Reset** (`reset.ts`) runs in two phases, so nothing still running can write a file after it
was deleted (pending JSON writes, window bounds, API log appends, the SQLite worker; Windows refuses to
delete open files):

1. `resetApp(word)` (allowed while locked) checks the word (RESET / 重置), writes `userData/reset-pending`
   with the language and theme, disconnects, closes the database (each bounded to 1.5 s), then
   `app.relaunch()` + `app.exit(0)` (no before-quit, so nothing is flushed). Development and capture runs
   exit without relaunching; their next launch finishes the reset.
2. The new process, only when it holds the single-instance lock and before any service opens a file,
   deletes Tape's own files by name (the JSON documents with their corrupt backups and temporary files,
   `lock.json`, `tape.db` with WAL / SHM and corrupt copies, the `api-YYYYMMDD.log` files in the log
   folder) and writes `settings.json` with the kept language and theme. After ready it clears the renderer
   storage (`session.clearStorageData`, `clearCache`) and removes the marker last, so a crash midway resets
   again. The first snapshot has `afterReset`: Settings › Connection opens and this launch does not
   auto-connect. Files that could not be deleted are listed in a notification. The folder itself is never
   removed: Chromium's files and the single-instance lock live there.

## Renderer

* `src/renderer/src/state/store.ts` — mirrored main state + cross-feature UI state (page, current
  instrument, order ticket, dialogs). Feature-local UI state stays in the feature. A new connection
  session (`ConnectionState.session`, see *Connection*) empties the mirrors and closes what was
  opened on the previous one (`state/sessionReset.ts`, called by `bridge.ts`).
* `src/renderer/src/features/<feature>/` — one folder per feature. Each feature declares its own
  strings with `createMessages({ en, zh })` (see `src/renderer/src/i18n/index.ts`).
* `src/renderer/src/ui/primitives.tsx` — controls that reproduce the design (Toggle, Segmented,
  Chip, TabItems, TextInput, Button, Modal, KeyValueRows, AccountTag, Popover, MenuItem).
  `ui/select.tsx` has the drop-down menus (Dropdown, MenuHeading, MenuChoice, and Select, a 34px box
  whose options may carry a `group` heading and, with `showWhy`, show why one is unavailable): the
  order ticket's and the alert dialog's, and the context menus of the alerts list, the positions table's
  option rows, the activity panel's option rows and the chain's cells. A Dropdown also closes on a press
  on the body, which only locking makes (`state/lockActions.ts → closeTransientUi`). Segmented and
  TabItems items carry `data-key` (and `data-active` on the selected one) for UI tests. `Modal` swallows
  the rest of a double-click that began before it opened (`isCarriedOverClick`: a click with `detail` > 1
  within 500 ms), so the second click of a double-click on Submit neither closes the review on its
  backdrop nor presses a button that came under the pointer. `KeyValueRows` marks a `changed` row (a
  modify's before → after) with an accent bar. `AccountTag` is the outlined PAPER / LIVE tag (live in
  red) of the top bar and the review.
* Design tokens are CSS variables in `styles/tokens.css`. The root element carries
  `data-th` (dark | light), `data-sk="a"` and `data-cv` (cn = red up, us = green up).
  Always use `var(--up)` / `var(--dn)` for price direction, never raw red/green. A new profile
  gets cn in Chinese and us otherwise (`defaults.ts → defaultUpColor`, set with the language at first
  launch, and for a settings file without it, such as the one a Forgot-PIN reset writes); a saved
  choice is never changed. Color-blind mode (Settings › General, `appearance.colorBlind`: off,
  redGreen or blueOrange) sets `data-cb`, which maps `--up` / `--dn` per theme to `--rgGreen` /
  `--rgRed` (red and green set further apart: a lighter, teal-leaning green in dark, a teal green and
  an orange-leaning red in light) or `--cbBlue` / `--cbOrange` (blue in green's place, orange in red's),
  in either convention, and draws up candle bodies hollow (`--upBody` / `--upEdge`; up wicks stop at
  the body, `chartMath.ts → buildChart`), so up and down differ by shape too. The pairs were checked
  with the dataviz validator (OKLab dE under protanopia and deuteranopia: red–green 20 in dark and 10
  in light, blue–orange 23 and 25, where green / red have 7.9 and 2.3; text contrast and the moving
  averages are noted in tokens.css). Only up / down change: `--r` (errors, live) and the accent stay.
* `ConfirmRequest` (the shared confirmation dialog, `layout/Dialogs.tsx`) takes optional `warnings`,
  red lines after the note: what the action costs or why it may fail (a stop-loss left without
  protection, Read-Only API on, and IB's live trading port in Settings › Connection's reconnect and
  live-port dialogs, `settings/logic.ts → isLivePort`).
* `src/renderer/src/lib/retiredKeys.ts` — per-device `localStorage` keys of features that are gone,
  removed at startup (`main.tsx`): `tape.dash.v1`, the Portfolio dashboard's layout.

**Navigation.** `Page` is `acct | trade | set`: the top bar shows Portfolio and Trade (Settings is
the sliders icon). The Portfolio page has the tabs Positions, Orders and Trades
(`features/portfolio/uiState.ts`: `pos | ord | fill`, kept across page switches); `showPortfolio(tab?)`
opens the page on a tab, or on the last one. ⌘1 / Ctrl+1 and the menu's Portfolio open Positions,
⌘3 / Ctrl+3 and the menu's Orders (the `page-orders` command, `menuTemplate.ts`) Portfolio › Orders,
and the top bar's Portfolio keeps the last tab; the Trade page's activity panel's "All orders ›" opens
Portfolio › Orders. A notification's click: in the bell, `notifications/model.ts → notificationTarget`
(a fill → `trades`, an order update → `orders`, an option risk alert → `opt`, anything else → `chart`
from Settings, else null: only the instrument is selected); from the system notification center, main's
`notificationModel.ts → viewForKind` (the same, `chart` otherwise) in the `openContract` event's `view`.
A cancelled, rejected or no longer working order's notice carries `orderDone` (`main/ib/orders.ts`; kept on order
notices only, through the store too): Portfolio › Orders lists working orders only, so such a notice
goes where any other notification does.
Both end in `orders/navigation.ts → openNotificationTarget`: `trades` / `orders` select the instrument
and open Portfolio › Trades / Orders, `opt` opens the option chain of the underlying, `chart` the chart.
While a dialog holds the screen (`store.ts → isDialogOpen`: the order review, a confirmation, Cancel
all, the alert dialog, the PIN dialog) the ⌘ shortcuts and menu commands (`App.tsx → runCommand`)
do nothing but lock, and the ticket's and the floating panels' keys wait.

**Top bar** (`layout/TopBar.tsx`). Before the bell, the account badge: "LIVE · U18630011" outlined in
red or "PAPER · DUP899854" muted while connected (the id only while Settings › Privacy shows account IDs;
the word never hides), else OFFLINE / CONNECTING; a click opens Settings › Connection. Beside it the
Read-Only API chip and, while TWS / IB Gateway lost IB or does not answer, the health chip (see
*Connection*). Left of the bell, while do-not-disturb is on, a DND tag (`features/settings/DndIndicator.tsx`:
its tooltip says when it ends, a click opens Settings › Notifications). Settings › Connection lists every
account of a login that manages several and marks the one orders go to (the connection's `account`, IB's
first; there is no picker). A host, port or client id change there asks first
(`settings/logic.ts → connectionChangeAsk`): while a session is live or being established, the
reconnect dialog (the account being left, working orders staying at IB, which orders Tape can no longer
cancel one by one, and IB's live port in red); while disconnected, only a switch to a live trading port.
A live port is also marked in red under the Port field, the saved one or the one being typed
(`enteredPort`). Turning auto-reconnect off asks first too (a dropped connection then stays down; a
reconnect under way stops at once), as do, in Settings › Notifications, turning off the system
notifications of fills, orders, the connection or option risk, turning the sound off, and None for the
order or other sounds (`soundPickAsks`: the categories with critical notices, which would then play none).
Turning any of them on saves at once.

### Trade page (`pages/TradePage.tsx`)

Two fixed views, Chart and Options (`tradeViews.ts → TRADE_VIEWS`; `TradeView` is in memory only,
`chart` at launch); Level 2 is the order ticket's Book, not a view. Both views live in one grid (one
element, so `useSplitHeight`'s measurement, bound once to it, stays current): the view top-left, the
activity panel (`chart/SymbolActivityPanel.tsx`) under it and, on Chart with the ticket docked, the
order ticket in a 340px column. The panel has one height and one collapse state for both views
(`tape.trade.activityHeight`, `tape.trade.activityCollapsed`; 150px by default, at least 76px; a drag
36px below that collapses it to a 32px bar) and stays mounted when the view changes; what must stay
above it differs: 200px of chart, 320px under the options desk (its header, tabs and a usable chain).

**Activity panel.** The current symbol's positions (the stock and its derivatives: stock first, then
options by expiry, strike and right, `activityModel.ts → byInstrument`) and its open orders (newest
first), each under column names, with Modify / Cancel for the orders Tape can cancel and, for the
others, who placed them with a "Why?" (`orders/OrderActions.tsx`, as on Portfolio › Orders), and "All
orders ›" (Portfolio › Orders). An order's Last cell (see Orders › Last price) follows "qty @ price"
where contract and status keep 200px between them beside it (`orderModel.ts → lastColumnFits`: from
about 758px of panel with the 12-hour clock, so not beside the docked ticket in a 1180px window while
the watchlist is open); narrower, the column and its name are left out and the last price is in the
tooltip of "qty @ price". The positions show IB's figures as Portfolio › Positions does
(`portfolio/calc.ts → positionRow`): IB's average cost, the value and unrealized P&L from
`reqPnLSingle`, else the portfolio update (the cell's tooltip says which), and the day P&L from
`reqPnLSingle` only (IB sends it nowhere else); no share of net liquidation. The panel's own quote
owner, `symbol-activity` (visible; options with the `option` profile: their lines are mostly open
already for the options risk watcher, and the stock's for the chart or the desk), serves the exposure:
under the options desk the panel adds the underlying's in its header while an option is held
(`portfolio/exposure.ts → portfolioGreeks` with `portfolio/GreeksLine.tsx`: Δ sh, $Δ, Γ, Θ/day,
Vega/pt, or "Greeks: waiting for IB on N options"), DTE (New York days, `optionDte`, in the accent
within `SOON_DAYS`) and Δ (`positionDelta`: a stock's shares, so the column adds up to the exposure's
Δ) after Position, and a click on an option row selects its expiry and the Chain tab (`useDesk`). Under
the desk a click on the stock's row, and under the chart on any position row, opens that position's
own chart, and a click on an open order (not on its Modify / Cancel) its instrument's
(`orders/navigation.ts → openRowChart`: an option's SMART-routed, a stock's as the stock). Under
either view an option row's context menu opens the option's own chart (`orders/navigation.ts →
openOptionChart`: SMART-routed as its quotes are; the option becomes the ticket's instrument). Modify
from the options view switches to the chart, where the ticket is. An order just placed from a floating
panel flashes for 15 s from IB's acceptance (`activityModel.ts → isFreshOrder`,
`state/orderFeedback.ts`). The options desk itself has the tabs Chain and Volatility. The Volatility
tab's charts (`VolatilityTab.tsx`) share one frame (`Plot`): IV % at round values on the left with
faint gridlines (`options/svg.ts → niceTicks`) and x labels under the plot at their places, those that
would touch dropped (`fitLabels`, the spot price first): strikes for the smile, expiries placed by
days to expiry for the ATM term structure, months and years for the 52-week IV history (the price
chart's daily ticks, `chart/chartMath.ts → timeTicks`, over the IV bars' dates); the term chart's
ex-dividend and earnings lines are labelled in a row under its axis, stacked when close
(`stackLabels`), and the smile and the history read out the values under the pointer (`Readout`).
Its analytics are pure functions in `options/vol.ts`. HV comes from the underlying's daily TRADES bars
(`data.ts → useDailyCloses`, the price chart's 2 years, today's bar only after 16:00 New York): close
to close over 21 sessions for HV 30 (IV30's 30 calendar days), 10 / 20 / 60 too; on the IV bars' dates
it gives IV / HV's place in its year (rich ≥ 80th percentile, cheap ≤ 20th; without bars the fixed
1.2 / 0.9 cut-offs) and the history's HV line. IV30 / HV30 uses the underlying's 30-day IV (tick 24,
else its last daily IV bar, the same "now" as the history's IV − HV), not the selected expiry's ATM IV.
The skew is the selected expiry's 25Δ put IV − 25Δ call IV with the butterfly against ATM,
interpolated in delta over the OTM options (puts at or below the price, calls at or above, none bid
at 0). The Vol tab subscribes the rows around ATM (it has no chain to scroll), and when an index's
tight strikes put a 25Δ strike beyond them, the OTM options at the three listed strikes nearest it as
`options-wings` (`model.ts → wings`, at most 6 lines). That strike is Black–Scholes 25Δ solved at the
smile's own IV there (`vol.ts → wingStrikes`, `smileIv` over the OTM IVs quoted so far, flat beyond
the farthest): OTM puts trade above the ATM IV, which puts 25Δ farther out, so at the ATM IV the
wings would miss it. The strikes are solved again after each render from the quotes (an effect sets
`wingKey`), and move out as the wings' own IVs come in until they bracket 25Δ. The smile draws the
OTM IV of the rows and the wings, one curve (puts below the price, calls above); its y range spans at
least 2 vol points (the term chart's 1), so a flat smile is not stretched into the quotes' rounding. The term structure
samples 8 expirations (16 lines, `chain.ts → termExpiries`): the selected one, one a week for the 3
nearest weeks (a week's third Friday, else its last date: Friday among daily expirations), then one
per monthly cycle, leaving out any past its close (today's after 16:00 New York); each point keeps its
ATM strike, IV, the call's and put's marks and years to expiry. From them the expected-move table: ±1σ
= price × IV × √t with its range, the ATM straddle, the forward vol from the previous expiry
(`forwardVariance`: below zero shown as "<0"), the ATM IV at 30, 60 and 90 days linear in total
variance (`ivAt`) and the curve's shape (`termShape`, 90 vs 30 days by 3%). The event move is the
variance an expiry holds beyond the base around it: m² = (forward variance into it − the mean of the
forward variances before and after) × the interval (`eventVariance`, the one before alone for the last
expiry), so a rising or falling curve does not change it; below half a day of base variance it is
"no extra move priced yet", and with nothing to read a base from only the earnings date shows. Its
expiry is the first after the next earnings when Wall Street Horizon gives a date (`useNextEarnings`,
stocks only; a report dated today is past from 09:30 New York, or 16:00 after the close,
`upcomingEarnings`), else one whose
forward variance peaks over its neighbours by 1.08² and at least 3 days of base variance
(`findEvent`), looked for only within 35 days: with ATM IVs 0.3 points off, monthly expiries farther
out show false events 1 to 3 times in 100, the near weeks about never. The demo prices a 3–7% earnings
move into its stocks' option IVs, IV30 and the IV history's last close (`demo.ts → withEarnings`; its
ETFs report no earnings), and gives a strike's call and put one IV (the skew is in `smileVol`). IV changes since the last IV bar
before today (New York), and IV rank / percentile are read over 13, 26 and 52 weeks of the IV bars
(`ivRanks`). A call's or put's
context menu in the chain (any of its cells) opens that option's chart; back on Options the desk keeps
the chain it came from (`options/data.ts → underlyingOf` with the desk's current underlying,
`deskStore.ts`), so the strategy's legs stay. An option selected otherwise maps to its underlying as a
position does (`portfolio/calc.ts → underlyingOf`: an index option to its index), as does the
instrument a ticket's price condition watches (`ticket/ticketModel.ts → conditionContract`).

### Order ticket (`features/ticket`)

The ticket keeps the design's simple form: five order types, quantity and price, TIF, and a
collapsed "Advanced" section. Everything else is one step away:

* **More ▾** opens the other order types grouped as touched, trailing, auction (with market / limit
  on open as MKT / LMT + OPG), midpoint & pegged, and other; each with IB's code and a one-line
  hint. A chosen one is described under the type row, and its price fields replace the main ones
  (trigger, trail with initial stop and limit offset, optional cap, offset by amount or percent).
* **Advanced** keeps the trading session on top and puts the rest in collapsible sections that sum
  up what is on when closed: take profit / stop loss (stop-loss type and adjustable stop),
  conditions (up to five rows of price, time, % change, volume, margin cushion or execution, joined
  by and / or; submit or cancel when met; incl. extended hours), fill (all or none, minimum
  quantity, hidden, sweep, discretionary, iceberg, forex amount), trigger method (stops and touched
  orders only, filtered by instrument), IB algo (offered per instrument, with a parameter form from
  `orderRules.ts → ALGOS`), routing & OCA, good-after time and note. The toggle line lists what is
  on ("Advanced · Extended hours · TP/SL · AON · Adaptive").

The ticket's state, rules and submit flow are one controller (`useTicket.ts`); `parts.tsx` holds its
parts (quote boxes, side, order types with the More menu, quantity, price, TIF, Advanced, totals, submit)
with a size scale. The docked ticket (`OrderTicket.tsx`, `DOCKED_SCALE`: the design's column exactly) and
the floating ticket (`features/panels/TicketFloat.tsx`) lay out the same parts, the Book included.

**Book** (`DepthBlock.tsx`, `depthModel.ts`). With Level 2 on (Settings › Market Data), for a tradable
instrument, five levels a side (`BOOK_LEVELS`; asks above bids, size bars in the bid / ask colors, a rule
over the best bid). The docked ticket (and the floating ticket's narrow layout) shows it between the bid /
ask and the side switch, the floating landscape layout in its market column; a click behaves the same in
every layout: it loads a limit order at the level, buying at an ask and selling at a bid, and drops the
previous trigger and limit offset (`levelPatch`); while modifying only the price follows (the box a quote
fills, `quickActions.ts → priceTarget`: the limit, or the trigger of a stop or if-touched order; side and
type stay; a market order takes nothing), and the tooltip says which (`levelTarget`). It keeps a fixed
height while shown, five rows a side (blank where IB sends fewer, "Waiting for the book…" before the first
levels, "No book (code)" after an error that ended the line), so the entry fields under it never move;
IB's 2152 (some exchanges only) leaves the levels shown. One renderer depth owner, `ticket-book` (the
docked and the floating ticket are never both mounted), through `state/depthSubscription.ts`. Settings ›
Market Data's Level 2 note explains a book error (subscriptions and lines).

`buildOrder.ts → composeOrder` turns the ticket into a request (always, noting the first problem);
`buildOrderRequest` refuses a problem and then runs `orderProblems`. The same composed request
decides what is greyed out: `choiceProblem(input, patch, field)` composes the ticket with the choice
applied and returns the first rule problem involving that field (`problemsInvolving`), ignoring
values still to be typed (a group name, an algo parameter). The ticket's current combination
problem is shown in red under the TIF row. The contract's `orderTypes` and `validExchanges`
(`useContractInfo`) feed the rules.

"Modify" (`orders/model.ts → ticketPatchFromOrder`, used by Portfolio › Orders, the Trade page's
activity panel and the floating ticket's status strip; from the options view it switches to the chart,
where the ticket is: `panels/actions.ts → modifyOrderInTicket`) loads every attribute of the working
order into the ticket and opens the sections it uses; a modify sends switched-off attributes explicitly
(false / 0 / ''), since IB replaces the whole order. What IB does not change on a working order is
locked with the reason: side, order type, algo (its parameters stay editable), OCA group, conditions'
kinds, operators, joins and mode (their values stay editable), destination, adjustable stop, trigger
method, sweep to fill, a relative order's offset mode, switching off a discretionary amount or
good-after time the order has, and session / TIF as before; orders sized by cash are not offered for
"Modify".

**The review** (`layout/Dialogs.tsx → OrderConfirmDialog`, its pure parts in `layout/orderReview.ts`)
is the only way an order is sent: `orderActions.ts → submitOrder` (the ticket, its ⏎, Modify, the
strategy builder) always opens it (while connected; otherwise a "Not connected" toast, since nothing could
be sent and the account is unknown) and only its Confirm calls `sendOrder`; there is no setting (the
former Settings › Trade › "Confirm before sending" is gone, and `storeSchema.ts` drops a saved
`trading.confirmOrders`). `submitOrder` stamps the order with the session, the account and paper / live
as connected (`PendingOrder.account`, `isPaper`), or, for a modify, the modified order's own account (a
login that manages several accounts may have Tape's orders in one that is not the connected one; main
modifies it there, and the floating ticket's strip follows the order in it); the title carries their PAPER / LIVE tag and the first
row is the account (`lib/account.ts → accountRow`: live in red, the id masked per Settings › Privacy,
the word never). Then every chosen attribute (`orders/attributes.ts`, shared with the lists and the
cancel dialog) and, for new single-instrument orders while connected, IB's estimate from
`previewOrder`: asking, then commission, initial and maintenance margin change (before → after),
equity with loan and IB's notice, or IB's refusal in red. Sending never waits for it. Red rows follow
(`orderReview.ts → warningRows`): prices that are not live (`PendingOrder.marketData`, from the quote's
market data type, `ticket/orderRisk.ts → marketDataOf`: delayed 3 / 4, frozen 2, none without a bid,
ask, last or mark), and the pre-trade checks (`orderRisk.ts → orderRisks`, computed at submit from the
position, net liquidation and buying power of the account the order goes to, `accountRiskContext`; of
another account than the connected one Tape lists neither, so they count as not known): `opensShort` (a
sell that opens or adds to a short), `flips` (long ↔ short), `largeNotional` (over 25% of net
liquidation, converted with IB's exchange rates), `overBuyingPower` (what the order opens beyond the
buying power; a written option's or a future's margin is left to IB's what-if, and a forex order sized
by an amount opens all of it), `farThroughMarket` (an LMT / LOC limit
more than 5% through the ask / bid, 20% for options, else the last price) and `marketOnStaleData` (a
market order, or a limit that follows the bid / ask or was filled from the quote, on prices that are
not live: `TicketState.limitFromQuote`, set by the floating ticket's bid / ask boxes and chips and a
Book level, cleared by any other change of the limit; `ticketModel.ts → limitFromQuote`). A check that
cannot run is a risk of its own, `unchecked`, one "Not checked" row per missing input: positions IB has
not listed yet (`StoreState.positionsLoaded`, false after each handshake and on a session change until
main's `positions` event says `loaded`), no account summary yet, or no IB rate from the order's
currency to the account's; a review never looks clean for want of data. A modify counts the
position only when its quantity grows. Any risk needs the tick "I have checked these warnings" (Space
toggles it) before Confirm can arm. While IB refuses requests in Read-Only API mode, a red line says so.
While Tape is not connected (a plain reconnect keeps the review) or TWS / IB Gateway lost IB or does not
answer (*Connection › Health*), a red line says so and Confirm does not arm (`mayArm`'s `held`); it arms
once the connection can carry the order again.

**Arming.** Confirm keeps the focus (`autoFocus`; never `disabled`, which would leave ⏎ on a button
behind the dialog) and arms `CONFIRM_ARM_MS` (600 ms) after the order arrives, or after the tick: until
then a capture-phase keydown handler holds ⏎ back (`orderReview.ts → enterAction`: a held ⏎ never
acts, ⏎ on Cancel after Tab closes at once, ⏎ with nothing focused confirms once armed), its click does
nothing, and it fades in. Escape and Cancel always work. Every dialog's Escape (the review, a
confirmation, Cancel all, the alert dialog, the PIN dialog) is marked handled (`preventDefault`), so
the floating panels (`panelKeyAction`, `escapePanel`) and the notifications panel leave it alone once
the dialog has closed. A danger `ConfirmDialog` (cancel an order,
disconnect, delete) arms its button the same way, and Cancel all its red button after the check box.

**Modify review.** `useTicket.submit` refuses a modify whose order is no longer working or that IB's
last list left out (`notReported`; a toast, no review; main's `modify()` refuses it too), and otherwise composes the order as "Modify" loaded it (`ticketPatchFromOrder` over the ticket,
`buildOrder.ts → ModifyBase`) by the same rules: `pendingOrder` compares the two sets of rows
(`modifyRows`: a differing row reads "before → after" and is `changed`, a lost one "before → —", a new one
"— → after"), adds a Filled row after the quantity when part has filled, and marks a modify that asks
for nothing new `unchanged` (`modifyChanges`, the requests compared with sorted keys): the review says
"Nothing changed" and its Confirm never arms. The title is "Modify order #58", the button "Confirm
modify #58". ↑ / ↓ do not change the quantity while modifying (B / S already keep the side).

**Ending a modify** (`store.ts → endModify`): once the modify is sent (`sendOrder`, only while that
order is still the one being modified: a Modify started meanwhile stays), on "Cancel modify" (docked and
floating), when another instrument is selected and when Tape moves to another account or Gateway
(`sessionReset.ts`), the ticket starts fresh (`initialTicket`): nothing "Modify" loaded from the working
order (side, size, OCA group, conditions, algo, note…) carries over to a new order, whose review would
look like the one just approved. A session change starts it fresh without a modify too (on the same
instrument): a side or size prepared on the paper account never waits in the ticket of the live one.

**Instruments and defaults.** Selecting another instrument (`selectSymbol`: the watchlist, search, a
notification, Modify of another contract) starts the ticket at that instrument's default size
(`defaultQtyFor`: 1 for options, futures, futures options, warrants and combos, else Settings › Trade's
default order size) and Buy, and drops the typed prices; selecting the same one again keeps the size and
side. A new default in Settings › Trade changes the open ticket only where it still has the previous one
(`tradeDefaultsPatch`): a size typed or a session chosen on the ticket stays, as does a modify.

**Keys and sending.** The ticket's keys (`useTicketKeys.ts → ticketKeyAction`: B / S the side, which
drops typed prices like the side switch, ↑ / ↓ the size, ⏎ the review) act only while the focus is in
the ticket: the docked ticket (`OrderTicket.tsx`: its root is focusable, carries `data-ticket-keys` and
takes the focus when pressed outside a control; a field left with ⏎ or Esc hands the focus back to it,
`fields.tsx`) or the floating ticket's panel (`data-panel-root="ticket"`). A review dismissed with Esc,
Cancel or a click outside gives the focus back to the ticket or panel it was opened from (read as it
opens, `ui/focus.ts → keysHome`, `giveKeysBack` once it is gone), and so does a menu of the ticket closing
(`ui/select.tsx → Dropdown`: a pick with the mouse leaves the focus on the page). After Confirm the focus
stays on the page, so ⏎ pressed again and again never chains into a second review of the same order: the ticket (or the
bar an accepted order collapsed the floating ticket to) waits for a click. With the focus on the page
(after a symbol search, a click on the chart or the watchlist) they do nothing, so typing a symbol never
flips the side or submits; ⏎ only on the ticket itself, never held, and not while a dialog is open. Sends
from no floating panel (the docked ticket and strategy builder) share one in-flight guard
(`orderFeedback.ts → dockedSending`, `isPanelSending(undefined)`): from Confirm until IB answers (or
the 2 s wait ends) their buttons read "Submitting…" and are disabled, ⏎ does nothing, and a review
confirmed meanwhile stays open with a toast instead of sending a second order; a floating panel has its
own guard.

**Strategies** (`options/sendStrategy.ts`): a single leg is sent as a limit order on its contract
(a stock leg as the shares it stands for: it counts 100-share lots, as its description, the combo
ratios and the order's cost do); one row per leg as built ("Sell 1 × AAPL 10/16 230 Put",
in the side's colour; a credit combo is sent as SELL with the leg actions reversed, which would
mislead), the price and the amount as net debit or credit, a red row repeating the market warning for a
combo at market, and the checks that apply: a single leg like a ticket order (its price comes from the
leg's bid / ask), a combo by its size against the account and the legs' data (`strategyRisks`).

The quote boxes (`parts.tsx → QuoteBoxes`) show a red "Delayed 15 min" / "Frozen" tag under the bid / ask
for any quote that is not live (`useTicket → marketData`), and `SubmitBlock` a red line above the button
on a live account ("LIVE account U…: orders use real money").

The totals (`parts.tsx → Totals`) show the estimated amount (as composed, `buildOrder.ts →
composeOrder`: a forex order sized by an amount is worth that amount, not the share quantity it hides;
the review's Est. amount and the checks use the same) and IBKR's what-if for the order as it
stands (`ticket/WhatIf.tsx → useWhatIf`): the initial margin change (before → after in its tooltip)
and the commission, or IB's refusal in red. It asks 600 ms after the ticket changes (the symbol, the
ticket state or the session; a price that follows the market is not in the ticket state, so quote
ticks do not ask again) and is skipped while disconnected, locked, modifying, for combos and while
the order is incomplete (`useTicket → complete`: a value still to be typed, a price waiting for the
quote, a timing or rule problem, as `submit` checks), so Tape's own checks never show as IB's answer;
the order turning complete (the quote arriving) asks. A change drops the previous answer at once.
Main serializes previews and answers an identical request within 10 s from its last answer
(`orders.ts → preview`). The docked and the floating ticket show the same rows (only one of them is
mounted); the review dialog asks on its own. The strategy builder shows no margin of its own: a
single-leg strategy order gets IB's estimate in the review, a combo (BAG, two legs or more) none, since
the review and the ticket both skip what-if for BAG.

### Floating panels (`features/panels`)

The order ticket (Trade › Chart, 340px column) and the options strategy builder (Trade ›
Options, 384px) have a pop-out icon at the top right of their header. It turns the panel into a
floating panel inside the main window; the column goes and the chart or chain takes the full
width. The panel's dock-back icon puts it back in its column with the same state (the state lives in
the stores; nothing is copied). There is no separate OS window and no setting.

**Layer.** `FloatingPanels.tsx` (mounted by `App` over the content area under the top bar, inside the
`inert` app root) is an absolutely positioned layer that passes clicks through; its z-index (1) puts the
panels above the page content and below menus and popovers (4+), the top bar and its dropdowns, the
notifications panel, dialogs, toasts and the lock screen. The panels are non-modal: everything around
them stays usable. The ticket shows where the docked ticket would (Trade › Chart), the strategy
builder in Trade › Options (`actions.ts → panelShown`).

**Frame** (`FloatingPanel.tsx`, geometry in `model.ts`, pure and tested). The popovers' elevation (1px
`--ln` ring, popover shadow). A 36px header is the drag handle, with the title (ticket: "Order · AAPL",
name and primary exchange, last price and change, the session; strategy: "Strategy · AAPL", the
strategy and its expiry) and two controls: collapse ▾ and dock back. Eight handles resize it from every
edge and corner (pointer capture; the opposite edges stay put), between a minimum (about the docked
width × 420px; shorter content scrolls) and the content area less an 8px margin. The first time it
opens at 1000 × 625 (16:10) over the right part of the content area under the view tabs, smaller in a
small window. Pressing in the panel focuses it (`tabIndex=-1`), so its keys work: Esc in a field leaves
the field (focus goes to the panel), the next Esc collapses the panel (dialogs and menus take their Esc
first; `panelKeyAction`). With nothing focused, Esc still collapses the panel the user last worked in
— pressed in, or expanded by B / S, Modify or a quote — until they press somewhere else
(`shortcuts.ts → escapePanel`). The ticket's ⏎ / ↑ / ↓ / B / S work as docked, only while the focus is
in the panel (`useTicketKeys`), never from the page; ⏎ does nothing while the last order still waits
for IB.

**Persistence** (`panelStore.ts`, localStorage `tape.floatingPanels`, read and written in try/catch):
per panel `floating`, `collapsed`, the expanded rectangle and the bar's position, relative to the content
area. They are fitted into the area whenever it is drawn (`panelRect`, `barRect`), so a smaller window
moves a panel inside without forgetting where the user left it; a panel floating at quit floats at
launch.

**Layout.** The content lays itself out for the panel's own width (never the window's,
`layout.ts`): below 900px the docked panel's single column (the same component with the panel header
and the status strip); from 900px three columns that scale up a little from 1240px (narrower, the
ticket's ask box and More, and the strategy's leg descriptions, would be cut). Ticket
(`TicketFloat.tsx`): market (bid / ask boxes, a click fills the limit price; the Book,
`ticket/DepthBlock.tsx`, as docked; the position and working orders are in the Trade page's activity
panel), entry (side, order type and More, quantity with 100 / 500 / 1K / Position — Position closes the
connected account's position: its size and the closing side, which drops typed prices like the side
switch, `quickActions.ts → closePatch`; while modifying only the size, since IB keeps the side —,
price ± one tick with Bid / Mid / Ask on the tick — the mid rounds to the passive side, `quickActions.ts`
—, TIF, the trading session; "Modifying #1234 · Cancel modify" on top while modifying), confirm (the
Advanced sections as one-line rows that scroll, then fixed: the status strip, the totals (with IBKR's
what-if, as docked) and the submit button). Strategy (`StrategyFloat.tsx`, its own model and quote owners in
`options/strategyPanelModel.ts`): legs (template, the legs, "+ Add from the chain", net greeks), a
large expiry P&L chart with the statistics, and the order (net price ± a cent, `deskStore.netPrice`,
dropped when the legs change; type, TIF, condition, estimated cost, strip, send).

**After a submit.** An order sent from a floating panel carries its `origin` (`PendingOrder.origin`)
and reports through `state/orderFeedback.ts` instead of toasts: the button reads "Submitting…" and is
disabled until IB answers; the review dialog works as before. The status strip
(`OrderStrip.tsx`, `stripModel.ts`) shows "Submitted #1234" / "Modified #1234", the order line and IB's
live status: pre-submitted / working → partially filled with progress → filled with the average price,
the position change and the commission; cancelled; or IB's rejection in red (also the late Inactive /
201 case) with "Fix and resubmit" — the form keeps its values. An order the closing connection left
unconfirmed reads "Not confirmed" in red, without "Fix and resubmit": IB may have it, so the user
checks Orders first. Inline Modify / Cancel while it works and Tape can cancel it ("Cancelling…" while a
cancel waits for IB); × dismisses it; the next order replaces it. The strip remembers the account the order went to: it
never adopts another account's order with the same ids, compares positions only within that account
(`stripModel.ts → sentPosition`), and is dropped when Tape moves to another account or Gateway. The
new order flashes in the Trade page's activity panel
(`chart/activityModel.ts → isFreshOrder`, 15 s from IB's acceptance). An
accepted order (placed or modified) always collapses the panel to its bar; a rejection keeps it
expanded, and a late rejection expands a panel its order collapsed. The docked panels keep their
toasts; their buttons read "Submitting…" the same way (*Order ticket › Keys and sending*).

**Collapsed bar** (`CollapsedBar.tsx`): about 420 × 40 with the drag handle (symbol and last price;
strategy: name and net price), the latest order's status ("Buy 100 · 60/100", "Filled"), Buy / Sell
(ticket) and ▴. A click on the bar (without dragging) or the chevron expands it, as do ⏎ on the bar, B /
S while the bar has the focus (`shortcuts.ts → barShortcutSide`, with that side; never from the page),
Modify (orders list, activity panel, the strip) and a chain quote
(`actions.ts → openTicket`, `revealPanel`); docked, those actions behave as before. "+ Add
from the chain" shows the chain and collapses the strategy panel until a quote is picked. The bar has its
own remembered position (first: the bottom-right corner of the content area).

### Portfolio header (`features/portfolio/PortfolioPage.tsx`)

A fixed header over the three tabs (Positions, Orders, Trades) in two tiers (what is under it scrolls on its own, so no scrollbar runs beside it). Tier 1 (36 / 22px): net
liquidation, day P&L, unrealized P&L, realized today, buying power and excess liquidity. Under excess
liquidity hangs IB's margin cushion: a 3px bar with a tick at 10 % and "18.4% cushion", red below
`MARGIN_CALL_CUSHION` (`calc.ts → cushionBar`). It is positioned absolutely under the stat, so tier 1
keeps `alignItems: last baseline` and the 36 and 22px values one baseline; the row's bottom padding
holds it, and excess liquidity stays the last stat so that a wrapped row carries it on its last line.
Tier 2 is one 13px line of balances and margin that wraps item by item, each label and value on one
baseline (the sans label and the mono value sit 2px apart otherwise). Every figure is IB's own, as IB
sends it (`calc.ts → headerFigures`): Tape sums, re-marks and derives none of them, and one IB has not
sent shows "—". The last account's figures stay while Tape is disconnected or
(re)connecting (main replaces the summary only once a session is ready, and blanks it on a switch):
`calc.ts → headerStale` then dims both tiers and a line over them says why and since when, from
`AccountSummary.updatedAt` ("Disconnected · as of 09:41 AM", "Connecting · …", or "Another account · …"
for a summary that is not the connected account's).

**Orders tab.** `orders/WorkingTable.tsx` lists the working orders. A click on a row, as on a Trades
row, opens its instrument's chart (`orders/table.tsx → Row` with `onOpen`, `navigation.ts →
openRowChart`: an option's own, SMART-routed, a stock's as the stock, none for a combo); a click on a
control in it (Modify, Cancel, Why?, all `role="button"`) or one that ends a text selection does not.
Its actions cell
(`orders/OrderActions.tsx`, `lib/orders.ts → orderRowAction`) offers Modify / Cancel only for an order
Tape can cancel, "Cancelling…" while a cancel sent from here waits for IB (`StoreState.pendingCancels`,
so a second click sends nothing), and for the others who placed them ("Other app" for client 0,
"Client 12", "Other account") with a "Why?" (`orderActions.ts → explainCancelBlock`) that says where
the order can be cancelled and offers Cancel all for another app's or client's order. The cancel
dialog (`confirmCancel`; a danger confirmation, so its button arms like the review's, see *Order
ticket*) names the order and its account (PAPER / LIVE, live in red, the id hidden
per Settings › Privacy, `lib/account.ts → accountRow`), what has filled, and for a bracket the exits cancelled with a parent or what
cancelling one exit leaves (a stop-loss: the position without stop protection, now or once the entry
fills, in red). After it: a toast
when IB has cancelled the order, else "Cancel sent", then the order list has 10 s to show it
cancelled before a warning says to check it. The tab bar's "Cancel all…" (while connected and an
order IB still reports works) opens `layout/Dialogs.tsx → CancelAllDialog`: every such order of the
login with who placed it, the accounts (PAPER / LIVE), a red warning that IB cancels every open order
of every account of the login (also IBKR Mobile / TWS GTC orders and protective stop-losses) and that
it cannot be undone, then two steps no setting skips: a check box naming the count, and the red
"Cancel N orders", armed 600 ms after it (`CONFIRM_ARM_MS`); a changed list unticks the box. ⌘⌫
("Cancel last order", `lib/orders.ts → lastCancellableOrder`) takes the newest order Tape can cancel
(never a bracket exit while its entry works, has filled, or is not listed: IB cancels the exits of an
entry that did not fill, so a working exit without its entry protects a position, and the cancel
dialog then warns about a stop-loss as for a filled entry), says so when only other apps' orders work,
and does nothing while a dialog is open. Portfolio › Orders asks IB for its lists when it opens
(`refreshOrders`, as Trades does `refreshExecutions`).

| Figure | Source |
| --- | --- |
| Net liquidation, Buying Power | `NetLiquidation`, `BuyingPower` (account summary) |
| Day P&L, Unrealized P&L, Realized Today | `reqPnL`'s daily, unrealized and realized P&L, as IB sends them (it marks at its own prices; nothing is re-marked or summed from the rows) |
| Excess Liquidity, cushion | `ExcessLiquidity`; the cushion is IB's `Cushion` tag (a fraction: 0.942 shows "94.2% cushion"), red below `MARGIN_CALL_CUSHION` (10 %) |
| Cash / Margin loan | `TotalCashValue`; a negative value reads Margin loan, shown positive |
| Stocks, Options | IB's `StockMarketValue` / `OptionMarketValue` (account updates, about every 3 minutes; paper accounts send them only as `$LEDGER-…` keys). IB sends one row per currency plus `BASE`, for the plain keys as for the `$LEDGER-…` ones; only the `BASE` row is read (`account.ts → accountValueField`): a currency's own row holds that currency's positions only, the account currency's row too |
| Init margin, Maint margin | `InitMarginReq`, `MaintMarginReq` |
| Leverage | IB's leverage (gross position value / net liquidation) of the securities segment: `Leverage-S` from the account updates, where a live account sends it (it answers no `Leverage` to the account summary; `account.ts → accountValueField`), else the summary's `Leverage` / `Leverage-S` (`summaryField`). The commodities segment's `Leverage-C` is never taken for it: while that segment holds anything (`GrossPositionValue-C` not 0: futures) it shows beside it, "0.89× · C 2.10×" (`calc.ts → headerFigures`, `leverageLabel`), both IB's as sent |
| Accrued div | `AccruedDividend` |

### Portfolio positions table (`features/portfolio`)

The Positions tab (`PositionsView.tsx`: a toolbar line, `PositionsToolbar.tsx`, over the table,
`PositionsTable.tsx`) shows the columns the user picks in the column editor (`ColumnEditor.tsx`, the
"Columns" button on the toolbar), grouped (see Positions grouping below), by default Symbol, Position, Avg
cost, Price, Value, Unrl. P&L and Day P&L. `columns.ts` is the catalog (pure; 107 columns in eight
groups: Position, Contract, Quote, Statistics, Short selling, Dividends & earnings, Options, ETF /
futures / bonds), with the instrument types each column applies to (and, for the ETF columns,
`when`: a stock IB types as ETF / ETN / ETC / ETP), its minimum width, format, sort type, accessor,
cell tooltip, the add-on quote profile it needs and whether it is verified. `cells.ts` formats the
cells, `columnsState.ts` holds the pure edits (the order, a dragged header's slot, the widths and the
grid tracks), the reading of stored preferences, the sort cycle and comparator and the held group and
row order, and `columnStore.ts` persists them. `usePositionColumnData.ts` reads what the shown columns
need beyond the rows (the positions' quotes, their contract details, the holdings' earnings), each
only while a shown column needs it, and asks for the shown columns' extra generic ticks.

**IB's own data.** Every column outside the Calculated by Tape group shows IB's own value, as IB
sends it; that group's (change, mid, spread, cost basis, …) are worked out from IB's fields and say
so. Each column's tooltip names its source ("IB · tick 4 Last (delayed 68)", or "Tape ·" and the
formula; `messages.ts → sources`; a test keeps them complete in English and Chinese). The header's
tooltip and the column editor's rows show it with the app's own tip (`ui/OverflowTip.tsx →
useHoverTip`, `HoverTip`), not a native title: that one comes after 1–2 s, goes at the slightest
move and not at all while the rows under it re-render; the app's comes once the pointer rests
(350 ms), at once on the next header or row, and goes on a press, a key or a scroll. The symbol's
tip gives the company's full name (IB's `longName`, an option's underlying's; on an underlying's
group row too), so the contract details are read for every row (from main's cache), not only while
a column shows them. A text cell's note (its source) goes in its overflow tip (`useOverflowTip`'s
`extra`), under the full text while it is cut.

**Tooltips everywhere** (`ui/GlobalTip.tsx`, mounted once at the app's root). Every other `title`
in the app is shown the same way: one capture-phase `pointermove` listener on the document finds the
element with a title under the pointer (`tipHost`), moves its text to `data-tip` (so the system shows
nothing; `aria-description` keeps it for assistive technology unless the element has a label) and
shows the app's tip under it once the pointer rests, at once right after another tip closed
(`markTipLeft` / `tipDelay`, shared with the hooks), until the pointer leaves it, a press, a wheel,
a key, a scroll that moves it, a resize or a blur. React sets a title again only when its value
changes; the next move, or a `MutationObserver` while the tip shows, takes the new text. Hover areas
of the hooks' tips carry `data-own-tip` and are left to them. A title that only repeats the
element's text (the full name of a cut one) shows only while that text is cut (`isTruncated`). Every
tip starts where its element's text does (`tipGeometry.ts → tipLeft`: a right-aligned number's or
header's, not the wide cell's left edge; an icon's own edge). The lock screen's own titles show over
it (z-index 45), every other tip under it (35). The panel under the chart gives a number's full value
in its overflow tip only while it is cut, with IB's source under it (`NumCell`). Where IB sends one datum twice, one
column shows it, the real-time source first (`calc.ts → positionRow`, one field per datum on
`PositionRow` with its `…Source`): Price is IB's mark (tick 37), else the portfolio update's
`marketPrice`; Value, Unrl. P&L and Realized P&L are `reqPnLSingle`'s `value`, `unrealizedPnL` and
`realizedPnL`, else the portfolio update's `marketValue`, `unrealizedPNL` and `realizedPNL`; Day P&L is
`reqPnLSingle`'s `dailyPnL` (IB sends it nowhere else). Each source stands on its own: IB's "no value"
for one `reqPnLSingle` figure (`account.ts` clears it, the daily P&L and the value too) lets only that
cell fall back. The cell's tooltip says which source it shows ("IB P&L (real time)", "IB mark price
(real time)" or "IB portfolio update (every 3 min)", `CellWords.sources`). Avg cost is IB's
`averageCost` as sent (per contract, the multiplier and commissions included). A cell is empty when
the column does not apply to the instrument (Strike on a stock) and "—" when it applies but IB has
not sent the value; no value is carried over from an older one. The mark comes on the position's own
line: the `portfolio` owner (`usePositionRows`) wants every position with the `mark` profile (generic
tick 221 on STK, FUT, CASH, CRYPTO, OPT and FOP lines, the types the probe saw a mark on; IB sends it
on delayed lines too), so Price needs no line of its own. It is a base profile, so a line IB refused a
column's add-on on (321, `core` level) keeps it. Bonds, CFDs and warrants get no mark, so their Price
is always the portfolio update's; so is the Price of a line that no longer sends data (a final error:
its slot went to a visible view at the line limit, or IB ended the line), whose last mark is not real
time any more (`calc.ts → liveMark`). The bell's option risk alerts (`options/risk.ts`) measure a loss
with the row's IB unrealized P&L against the premium (quantity × IB's average cost), a threshold of
the rule itself that no table shows. Their ids carry the position's account, so a notice given for one
account never silences the same alert in another, and the notification names the account (paper or
live, with its id unless account ids are hidden; `options/riskWatcher.ts`). A notice stored under the
id it had before ids carried the account (`rule:contractKey`, in localStorage
`tape.options.riskNotified`) counts as given: `dueRiskNotices` moves its stamp to the new id and drops
the old key.

| Group | Columns | Source |
| --- | --- | --- |
| Position | Name, Type, Position, Avg cost, Price, Value, Unrl. P&L, Realized P&L, Day P&L, Currency, FX rate, Account | `position` / `updatePortfolio` (`Position.averageCost` is IB's as sent, per contract); the mark (tick 37); `reqPnLSingle`, else `updatePortfolio` (see above); contract details; the account updates' `ExchangeRate` (paper accounts: `$LEDGER-ExchangeRate`) per currency, `account.ts → exchangeRateOf`, kept as `AccountSummary.exchangeRates` |
| Contract | Con ID, Local symbol, Exchange, Class, Mult., Expiry, Strike, C/P, Underlying, Industry, Category, Subcategory, Stock type, Min tick, Time zone, Trading hours, Regular hours, Contract month, Last trade, Expiration, ISIN, Market | The position's contract; contract details (`ContractInfo`, which main fetches for every position, so `getContractInfo` answers from its cache). The hours are today's sessions in the instrument's zone (`todaysHours`: a futures session from the evening before counts for the day it ends). Only IB's own values: Exchange shows "—" for SMART on non-stocks (Tape's stand-in until the position message names the exchange; `updatePortfolio` carries none), Mult. is the contract's multiplier as IB sent it (1 for a stock, never `multiplierOf`'s 100 for options). Underlying is IB's `underSymbol` (a futures option's is its future, `ESZ6`; the tooltip has the underlying's type and conId). Last trade is the day and time of `lastTradeDateOrContractMonth` ("20261016 16:00:00 US/Eastern" on server 193), in the user's clock, the zone in the tooltip, sorted by the instant (`zonedInstant`: 08:30 US/Central after 09:00 US/Eastern); ISIN comes from `secIdList` (stocks and ETFs) |
| Quote | Last, Last size, Last time, Bid, Ask, sizes, Bid / ask / last exch (stocks), Prev close, Open, High, Low, Volume, Last RTH (stocks), Halted, Data, Quote status | The ticks of the position's own line (the `portfolio` owner's `mark` profile: the basic ticks, stocks 318, options 100, 101, 106 and 221, plus 221 on stocks, futures, forex and crypto). IB's mark is the Price column (one column per datum). The exchanges are IB's letter codes as sent (ticks 32, 33, 84, live lines only: cleared with a new line and when it turns delayed). Halted keeps IB's code (`Quote.haltCode`: halted or volatility halt); Quote status is IB's last error, else 321 while the line runs without refused ticks (`ticksRefused`) |
| Statistics | 52w / 26w / 13w high and low, Avg volume, IV 30d, HV 30d, Call / put volume and OI, Avg opt. volume, Trades, Trades/min, Volume/min, Vol 3m / 5m / 10m, VWAP, Auction price, volume, imbalance and regulatory imbalance | The add-ons `range`, `volatility`, `optionFlow`, `activity`, `vwap`, `auction` (stocks; IV, OI and volume/min also futures) |
| Short selling | Shortable, Shortable shares, Borrow fee | `shortSale` (stocks): tick 46 as a word (above 2.5 easy, at least 1000 shares; above 1.5 on locate; else no), sorted by IB's value; tick 89; tick 111 as sent |
| Dividends & earnings | Div. past / next 12m, Next div. date, Next div., Earnings | The `dividends` profile (tick 59, live lines only; a summary without 12-month amounts, IB's `,,,`, reads as 0; "—" only while none came). Earnings reads `getEarnings` for the holdings' stocks (options show their underlying's, `useEarnings`, shared with the event chips: one per Positions tab, cached for the day): Wall Street Horizon's date, else IB's market scanner's (see *Corporate events*; the cell's tooltip names the source), with BMO / AMC / during, sorted by date, then before the open, during, after the close, unknown |
| Options | IV, Delta, Gamma, Theta, Vega, Und. price, Model price, PV dividends, OI | Tick 13 / 83 (`tickMap.ts` keeps the model's option price and dividends' present value too, `Quote.optPrice` / `pvDividend`), ticks 27 / 28, per share as IB sends them |
| ETF / futures / bonds | NAV, NAV high / low, Fut. OI, Bid / ask / last yield, Bond factor, CUSIP, Coupon, Maturity, Issue date, Bond type, Ratings, Features, Description | `etfNav` (ETFs), `futuresOi`, `bondFactor`; the yields come with every bond line. The bond fields are `bondContractDetails` (`ContractInfo.bond`), which `contracts.ts` keeps whole, so Name and Min tick apply to bonds too (Maturity is the date of IB's maturity, which server 193 may send as "YYYYMMDD HH:MM:SS zone"). Bonds of one issuer share a contract key (`BOND:symbol`), so they share one quote line (known, not fixed yet) |
| Calculated by Tape | Change, Change %, Chg. since open (and %), Mid, Spread, Cost basis, Unrl. P&L %, % of net liq, Div. yield, Put/call vol., Put/call OI, IV/HV, Days to last trade | The one group IB does not send (`calc: true`; the header tooltip starts with "Tape ·" and gives the formula, messages.ts → sources): Last − Prev close (or Open), as a fraction too; (Bid + Ask) ÷ 2 and Ask − Bid with a 0 bid allowed and no crossed quote; Position × Avg cost; Unrl. P&L ÷ \|Position × Avg cost\| (a short's gain positive); Value × FX rate ÷ the account's NetLiquidation (`CellCtx.netLiq`); Div. next 12m ÷ Price (`dividends` profile); put ÷ call volume and open interest (`optionFlow`); IV 30d ÷ HV (`volatility`); New York calendar days to `lastTradeDate`. A ratio without a positive divisor is "—" |

**Extra market data.** A column with a `profile` needs generic ticks beyond the position's basic line.
`addOnSubscriptions` lists one subscription per position and profile, for the positions the column
applies to and whose type the profile has ticks for, with the position's quote contract
(`quoteContract`, as the `portfolio` owner), so the keys are the portfolio's own: no line opens, and
the 95-line budget is unchanged. The renderer owner `positions-table` holds them; it stays a background
owner (not visible), so no line's priority changes either. The first set goes out at once; later
changes of the shown columns 500 ms after the last one (`latestAfter`, on the profile columns only),
while a change of the rows (a fill, an account switch, the first positions) goes out at once, in the
same commit as the `portfolio` owner's, so a new position's line is requested once, with its extra
ticks. Leaving the tab releases them at once. The default columns have no profile (Price's mark is on
the positions' lines already, the `portfolio` owner's `mark` profile), so the default view asks for
nothing more. Turning on such a column costs one cancel and one request per affected line (both on the
market data lane, so orders still go first); hiding it re-requests nothing (the line keeps its wider
list, `coversTicks`, until its next request), except VWAP: a line that carries RTVolume (233, a
message per trade) no owner wants any more is requested again without it (`subscriptions.ts →
lineServes`).

**Unverified columns.** The units the probe confirmed: ticks 15–20 are prices (float32-noisy, the price
format rounds them), 21 shares (IB's average daily volume), 24 an annualized fraction, 27 / 28 and 87
contracts (27 / 28 summed over the underlying's options), 29 / 30 contracts, 46 IB's code, 89 and 63–65
shares, 55 trades and 56 shares (futures: contracts) per minute, 37 a price, 86 contracts, 59 per-share
amounts in the contract's currency. A column whose unit or source is not confirmed carries `unverified`
with the reason in both languages (`messages.ts → unverified`): its tooltip ends with "Not yet
verified: …" and the editor's note says "Unverified". These are HV 30d, VWAP and the auction columns
(not delivered outside regular hours), Trades (when the count resets), Borrow fee (tick 111 read as an
annual rate, not compared with TWS), Earnings (the paper account has no WSH), the ETF NAV columns (no
NAV tick outside regular hours) and every bond column (no bond resolved on the paper account). The
editor's note also says "Extra market data" for a column with a profile and for the earnings column
(Wall Street Horizon requests for every stock held).

**Contract details, version 2.** `ContractInfo.v` (`CONTRACT_DETAILS_VERSION`, 2) marks the mapping
that built an entry: version 2 added the ISIN, market name, contract month, real expiration, last
trading time and zone, the underlying (`underSymbol`, `underConId`, `underSecType`) and the bond
details. A persisted entry below it (absent: 1) is returned at once and fetched again in the
background through `contracts.ts`'s `RefetchQueue` (one request per instrument, at most 2 in flight,
250 ms apart, only while connected, resumed on every handshake; the week-old refresh goes through it
too), since `reqContractDetails` shares the control lane that goes ahead of market data. The table asks
again for details still below version 2 after 5 s, 15 s, 45 s, 2 min and 5 min (`reaskDelay`, while
the columns are shown and market data is available, starting over when it comes back); main answers
those from memory.

Forex rows write their prices to IB's precision (5 decimals, 3 for pairs priced at 10 or more;
`cells.ts → priceDigits`); others use the shared price format. FX rate is IB's rate of the position's
currency (units of the account currency per unit of the position's; "—" until it has come,
`calc.ts → fxRate`); it also orders positions in different currencies by size (below), never shown
as a converted figure.

**Sorting.** A header click sorts ascending, a second one descending, a third one goes back to the
default order (the group with the largest position first, by |Value| in the account currency at IB's
rate, `calc.ts → rowSize`, and within a group the largest position first; never by a sum). Blanks sort last in both directions; text compares by the language's
collation, numbers in it as numbers; ties keep the conId order. Symbol sorts by underlying, then the
stock before its options, futures and futures options, then expiry, strike and right
(`contractOrderKey`). A sort orders the rows within each group, and the groups
(`groups.ts → orderGroups`): on Symbol by their label (a sector by its name in the user's language), on
any other column by the group's first row once sorted, its best member (Value descending puts the
group of the largest position first, Expiry ascending the group with the soonest expiry); ties by
group key. As values change the order follows at most once a second after the
previous re-sort (`RESORT_MS`), and not while the pointer is over the rows: their values update in
place, the drawn groups and the rows within each keep their places, new ones come last and closed ones
go (`heldGroups`, per group; a row that moved to another group shows in its new one); the pointer
leaving, a header click and a new grouping re-sort at once.

**Layout.** The card is its own scroll container (the page's account header has a variable height,
and a sideways-scrolling wrapper would keep the table header from sticking): the header row sticks at
its top and the Symbol cell at its left (reaching over the row's left padding, with a rule on its right
while the table is scrolled; `global.css`'s `.pos-row:hover > .pos-sticky` gives it the row's hover
background). Symbol's track is `minmax(width, 2fr)`, the others' `minmax(width, 1fr)`; narrower than
the sum of the minimums, the table scrolls sideways instead of cutting values. While it does
(`data-overflow-x` on the card, compared with the card's outer width), `global.css` styles the card's
scrollbars (`.pos-scroll`): on macOS that turns the overlay scrollbars, hidden until a scroll, into
classic ones, so the horizontal one stays in view at the card's bottom edge (the card, not the page,
scrolls both ways). A table that fits keeps the platform's look. The card keeps its vertical
scrollbar's room (see *Conventions*); while its columns overflow, `.pos-scroll[data-overflow-x]` sets
`--sbw` to the styled scrollbars' 10px, so the rows give back that width. Rows are keyed by conId
(contract keys collide for SPX / SPXW) and memoized: a row redraws only when one of its values, its
quote or its details change. The tracks reach the header and the rows through the table's
`--pos-cols`, so sizing a column redraws no row.

**Moving and sizing columns.** Both are pointer gestures followed on the window from the press to
the release (`followPointer` in `PositionsTable.tsx`), not HTML drag and drop (which needs the
system's drag session) nor an element's pointer capture alone (a capture that does not hold would
leave the gesture at the element's edge and its release unseen); Escape, the window losing the focus
or a context menu undoes either, and the click of a release that ends or follows one is swallowed, so
no header sorts and no row opens. A header pressed and
moved more than 4px sideways (`startsReorder`; Symbol's does not move) is dragged: it fades, a ghost
of it follows the pointer along the header row, the pointer shows the grabbing hand, and the slot
follows the pointer's x while it is level with the card (`dropMark` → `dropSlot`: before the first
header whose midpoint is right of it, never before Symbol; over the sticky Symbol the pointer counts
as at its right edge, so a header never lands among the columns scrolled under it); an accent line
marks it (none at the column's own edges, `slotTarget`, never over Symbol), the card scrolls sideways
while the pointer is within 32px of the side it is dragged towards (`edgeScroll`; Symbol's right edge
on the left), and the release moves the column in the same list the editor shows (`moveToSlot`). A
press released before that is a click (a sort). The editor's drag, ↑ / ↓ and Alt+↑ / Alt+↓ stay the
keyboard way. A 10px strip in the gap right of each header (`col-resize`; nothing at rest, as the Orders
and Trades headers; a faint `--ln` rule between two headers while the pointer is over the header row
(`.pos-head`) or a column is sized, a 2px line on the strip, in the accent while it is dragged) sizes its column: from
the width it is drawn at, live while the pointer is down, stored on release, between its catalog
width and `MAX_COLUMN_WIDTH` (640px, `dragWidth` → `clampWidth`); a press that does not move is no
resize, and a double-click gives the column its default width back (not one with a press that sized
it: a resize soon after a click ends in a double-click to the system). The strip lies outside the
header's button, so it never sorts or drags the header, and its press is not prevented, so it closes
the column editor like any press outside it. A sized column's track is its width in px; the others
keep sharing the spare width. So that the edge follows the pointer, the columns left of it stay at
the widths they were drawn at while it is sized (`liveWidths`: what it takes or gives back goes to the
columns right of it), and on release those that shared the spare width keep them (`sizeColumn`;
columns at their minimum, already sized or wider than the maximum keep theirs as they were). While the
pointer is down the table stays at least as wide as at the press, so a card scrolled to its right end
does not scroll back under the pointer; it settles on release. A column drawn wider than the maximum
(its share of a very wide card) is sized only once the pointer brings it within the maximum.

**Persistence.** `localStorage` `tape.positions.v1` holds `{ columns, sort, widths, groupBy }` per
device, in the Electron profile, so it outlasts a restart (read and written in try/catch;
`sanitizePrefs`: retired ids through `COLUMN_ALIASES`, unknown and repeated ids dropped, Symbol first,
a sort only on a shown column, a grouping other than `underlying`, `sector` or `none` read as
`underlying`; `sanitizeWidths`: unknown ids and non-numbers dropped, each width clamped, a column's own
width before a retired one's that maps to it). `COLUMN_ALIASES` maps the columns that showed one of
IB's figures twice to the one column each has now: `avgPrice` → `averageCost`, `mark` and
`marketPriceIb` → `price`, `valuePnlIb` and `marketValueIb` → `value`, `unrealizedPnlIb` and
`unrealizedIb` → `unrealized`, `realizedPnlIb` and `realizedIb` → `realized`, `dailyPnlIb` → `dayPnl`
(the sort and the widths too). Price, Value, Unrl. P&L and Day P&L keep their ids (`price`, `value`,
`unrealized`, `dayPnl`), so a stored choice or sort on one stays and now shows IB's figure. Tape's
other former calculated columns (% NLV, Cost basis, DTE, Mid, Chg, the position greeks, …) have no
equivalent and are dropped, a sort on one becomes no sort, and a stored list left with Symbol alone
(it showed only those) reads as the default set; Symbol alone as the user stored it stays. What 0.8.x
and 0.9 stored, without `widths` or `groupBy`, reads as before, grouped by underlying. The default
columns are not written out (only a sort, widths and a grouping other than by underlying), so they
follow later defaults until the user changes them; from then on, columns added to the catalog later
are not added to their list. A hidden column keeps its width, so showing it again brings the width
back. Reset to default removes the key (columns, sort, widths and grouping) and expands every group.
Which groups are collapsed holds for the session only (`collapsed`, by group key: the keys of closed
positions' groups would pile up in storage); so does the editor's open state, and leaving the page and
locking close the editor (`state/lockActions.ts`).

### Positions grouping, option lines and events (`features/portfolio`)

**Groups** (`groups.ts`, pure). The toolbar's Group by (the `Segmented` switch) groups the rows by
underlying (the default; key `u:` + `contractKey(underlyingOf(contract))`: an option under its stock or
index, a future and a futures option their own group, an option on a non-USD stock under that stock in
the option's currency, as its quotes, sector and events are), by sector (`s:` + the row's sector: options follow their
stock's) or not at all. Groups are structure only: a group of two or more rows draws a group row
(44px) with a caret, its name, its count and its underlying's event chip in the Symbol cell, and its
other cells empty. IB sends no group figures and Tape adds none up: no sums or shares of net
liquidation, and the toolbar holds Group by and Columns only. A group of one row draws only that
row, which stands for its group (the chip is on it), so a stock-only portfolio does not show every
row twice; without grouping every row stands for itself. A click on a group row (or ⏎ / space on its caret button) collapses it for the
session (`columnStore.ts → toggleGroup`).

**Option lines** (`cells.ts → optionLineText`, pure). An option or futures option row's second line
reads IB's contract: the right and the expiry, "Call · 10/16" (no days to expiry, no moneyness: IB
sends neither); other rows' read their type and sector. A click on a row opens its own chart on the
Trade page (`calc.ts → positionTarget`: an option's too, SMART-routed as its quotes are; a stock's as
the stock); an option row's context menu (a `Dropdown` under the cell, headed by the contract) offers
Open chart and its underlying's option chain (`calc.ts → chainTarget`), and the rows keep their
places while it is open.

**Exposure** (`exposure.ts`, pure), for the Trade page's activity panel under the options desk only
(see *Trade page*): `portfolioGreeks` adds IB's per-share model greeks of each option × quantity ×
multiplier, stocks count their shares in delta; "Greeks: waiting for IB on N options" (dimmed) while
an option still waits for its greeks, never a partial sum; dollar delta at the underlying price
(`underlyingPrice`: the option's model underlying price, tick 13, else the underlying's quote, else
a stock row of it; a futures option only the model price: its own quote is the premium), "—" without
one (`GreeksLine.tsx`). `positionDelta` is one row's share of the delta and `optionDte` its days to
expiry (New York's calendar, `shared/orderTiming.ts → nyDaysUntil`, the same in every time zone; never
negative; in the accent at `SOON_DAYS`, 7, or fewer).

**Events** (`events.ts`, pure). `nextEvents` keeps per held underlying the soonest of its earnings
(`getEarnings`: Wall Street Horizon) and its ex-dividend date (`Quote.dividends`, tick 456, live lines
only) from today (New York's) through `EVENT_WINDOW_DAYS` (14) ahead, earnings first on the same day;
other instruments and past dates are ignored, and without WSH only dividends remain. The chip reads
"Earnings 10/23 AMC" or "Ex-div 10/15 $0.24" (`eventLabel`; another currency "0.24 EUR"), a hairline
ring (a fill would vanish into the hovered row's --p2) that takes only the room the symbol leaves:
short of room it is cut with an ellipsis (in full in its tooltip), never the symbol.
`groups.ts → chipTargets` places it: on the group row when grouped by underlying with two or more
rows, else on the underlying's stock row, else (no stock held) on each of its option rows. Under the
rows a quiet line says what the chips cannot, only while a stock is held: IB refused WSH (the account
has no subscription), or the dates are unavailable while connected (`earningsState`).

**Data** (`data.ts`). The Positions tab subscribes while it is shown, under its own background quote
owner `positions-div` (the holdings' stocks, `dividends`); the positions' own lines (with the mark,
and an option's model greeks) are the `portfolio` owner's. `useEarnings` asks `getEarnings` once for
the tab (the chips and the earnings column) and again every hour. The Dashboard tab and its widgets
are gone; its per-device layout key, `tape.dash.v1`, is removed at startup (`lib/retiredKeys.ts`).

### Watchlists

Lists of groups of instruments, persisted by the main process in `watchlists.json`
(`storeSchema.ts → sanitizeWatchlists`). The built-in lists (Watchlist, Indices) cannot be deleted
or renamed: a missing one is restored and their name comes from the defaults, but their groups are
the user's and saved as edited. The renderer edits them with the pure functions of
`features/watchlist/model.ts` and commits the result (`actions.ts`).

* Groups are renamed and deleted from their header (✎ / × on hover or keyboard focus, or the
  right-click menu). Names are trimmed and unique within a list, ignoring case and counting both
  languages of a localized built-in name; a renamed built-in group gets a plain string name.
* Deleting a group removes its symbols (confirmed when it has any); a list keeps at least one
  group. The panel's `watchlist` quote owner is the current list's instruments, so the removed
  symbols' quotes are released with the next subscription set.
* Rows and groups are dragged to reorder them (`GroupList.tsx`; the pointer followed on the window
  from press to release, `ui/pointerDrag.ts → followPointer`, as the Positions headers, which share
  it): a press that moves more than 4 px drags, a shorter one is a click (a row picks its symbol, a
  header toggles its group). A row lands between the rows of any open group, an accent line marking
  the place (above a row's lower half, `model.ts → dropIndex`), at the top of an open group from its
  header, or at the end of a closed group dropped on its header (lit); a group lands between the
  others. The places are read from the drawn rows and headers (`data-wl-row`, `data-wl-header`), the
  dragged row or group left out, and the change is one `moveItemTo` / `moveGroupTo`. Near the
  list's top or bottom it scrolls (`edgeScroll`); Escape, a blur or a context menu undoes the drag,
  and the release's click is swallowed. Presses on the header's ✎ / × or in a name editor never
  drag.
* The current list and the collapsed groups are per-device preferences in `localStorage`
  (`prefs.ts`); collapsed entries of groups the list no longer has are dropped. The current list
  and each list's "Add symbol" target group (kept for the session only) live in `viewState.ts`, a
  feature-local store. The current list is the panel's own; the chart's star only sets target
  groups (a picked group becomes its list's target), so the panel's chips follow it, and the
  target survives collapsing the panel and switching pages.
* The chart header's star (`WatchStar.tsx`) opens a picker of every list that accepts the charted
  instrument (Indices takes only `IND`) or already holds it, each list's groups under its name and
  checked where it is (`model.ts → starSections`; a list without groups offers its default group).
  A click toggles one group (`toggleInGroup`). An unchecked group gets the instrument: added to that
  list, or moved there from another of its groups (`placeItem`, keeping the stored name). A checked
  one takes it out of that list (`removeFromList`), without a confirmation since one click puts it
  back. The picker stays open for more picks, keeping the lists it opened with (a stock unchecked
  in Indices keeps that section, so the rows do not shift and it can be put back), and closes on a
  press outside, Escape, another symbol or the lock. A picked group becomes that list's "Add symbol" target. The star is filled while any
  list holds the instrument, and its tooltip names the places. Membership is by `contractKey`, so
  another conId or exchange of the same instrument counts as in the list.
* Name editors closed with Enter / Escape and a group deleted from its header give focus back to
  a ✎ (the group's own, or the group now in its place) or to "+ New group" / "New list"
  (`ui/focus.ts → useRefocus`), so the next Enter works the list rather than going nowhere (the
  order ticket's keys never act from `<body>`, `useTicketKeys`).

### Alerts (`features/alerts`, `notifications/AlertsTab.tsx`)

The renderer edits alerts and shows how main watches them; main evaluates them (see *Alerts* under
the main process). Everything that can be pure is in `features/alerts/model.ts` (unit-tested).

**The dialog** (`PriceAlertDialog.tsx`, `AlertValueBlock.tsx`; the store's `alertForm`, opened by
`openAlertForm(contract, alert?, 'edit' | 'duplicate')` from the chart's bell, a watchlist row's menu
and the bell's list, which stays open behind it). The form (`AlertFormState`) keeps every input as typed.
Its *Alert type* is an `AlertKind`: a rule type, except that the 3- and 5-minute rules are an entry
each, every indicator is one (its signal is picked below it) and *Turnover ratio* is listed but never
available. The menu groups them (`ALERT_KIND_GROUPS`: Uptrend, Downtrend, Market data, Indicators,
Events) with a hint each; `kindProblem` greys out what the instrument cannot have, with the reason
(`ruleFitProblem`, no shares outstanding; *New headline* while the login's news providers are not
known, not listed, or none: `newsProblem`, from `useNewsProviders`, which asks `getNewsProviders()` on
open, on each connection or session change, and every 2 s while main is still asking IB). `withKind` keeps a typed value
across kinds of the same input (a price for "Falls below" and "Bid rises above") and starts the others
from a default: ±2 % of the last price (the bid / ask for theirs), 3 % for a day's change, 1 % for a
window, the average daily volume rounded to three digits (the `range` line profile, stocks), 5K for
sizes. The value blocks (`valueBlock`):

* price: the currency inside the input, −5 / −2 / +2 / +5 % chips (for price rules they also pick
  the direction), "From last +3.31%" and "already met, fires at once" (`alreadyMet` on the live price);
* percent: chips 1 / 2 / 3 / 5 / 10, "Now +1.24%" for a day's change (`dayChange`, main's reference:
  `liveChangeRef`), the window's rule for 3 / 5 minutes (when editing, main's measured change);
* quantity and size: `format.ts → parseQuantity` takes "10M", "1.5B", "1000万", "2亿"; a typed unit is
  spelled out under the chips; "Now 12.3M" (turnover "≈", from the stock's VWAP: the dialog asks for the
  `vwap` line profile, as main does);
* indicator: a Select of the indicator's signals (`SIGNAL_CHOICES`), its parameters (`signalParams`,
  Futu's defaults; RSI / KDJ level presets that follow the direction: 70 ↔ 30), the interval and the
  trigger (*On bar close* for crosses of two lines and levels, *Real time* for the price against a
  line or band, `defaultTrigger`). The preview reads the chart's bars of that interval (`barsStore`,
  slot `alert-form`) with the live price on the forming bar (`mergeLivePrice`, as main extends its
  feeds) through `shared/indicatorSignal.ts → readIndicator`, the function main tests the alert with:
  "Now: DIF 1.21 below DEA 1.31" ('live') or "Last closed bar: …" ('close');
* halt: Halted / Resumed;
* news: the login's providers as toggles (`newsChoices`; the last one on stays on), starting with the free
  ones it has (`defaultNewsProviders`, else all it has); an edited alert's providers the login lacks are
  listed in red with a line naming them, and while the list is not known its own codes are offered. A
  hint says these are IB's API news headlines (analyst actions, market columns, newsletters), not
  company filings, checked about every 5 minutes, and nothing from before the alert is announced; when
  editing, the newest headline main saw. No sessions (`formUsesSessions`), no line warning, and its own
  frequency hints (`freqHintNews`).

Under them, red or muted lines about the quote (not for news; `dataNote`, from main's
`shared/alerts.ts → dataAllows`): delayed data (3) a live-only rule waits on, delayed data a price rule
fires on (marked), frozen data (2, and delayed frozen 4) nothing fires on, bid / ask of one exchange
only (`Quote.source`). Then the frequency, the sessions (US stocks, `usesAlertSessions`; the last one on
stays on), remarks (counted in code points, `limitNote` blocks the 21st once an IME composition has
ended: `typedNote`, `TextInput`'s `composing`) and, editing an alert that is off, *Turn on when saved*
(on for a spent one-time alert, off for a paused one). `buildRule` turns the form into a rule with
main's checks (`sanitizeRule`): errors show under their field once it holds text, and the button
stays disabled. `formLimitProblem` mirrors main's limits on the disabled button; above
`ALERT_LINES_WARNING` (40) instruments with alerts on, a red line says alert lines go first. Create /
Save sends one alert (`alertFromForm` → `upsertPriceAlert`; sessions only when not the default), then
`setPriceAlertsActive` when it is to be turned on; a refusal is shown in the user's language
(`refusalText` knows main's English messages). ⏎ saves unless a button or menu has the focus, Esc
cancels (an open menu takes both first; neither while an IME composition is open, where Esc drops the
pinyin: `dialogKey`). Alerts do not trade, so there is no arming delay.

**The list** (Bell › Alerts). Alerts grouped by instrument in main's order (`groupByInstrument`), each
with `ruleSummary` ("5-min rise ≥ 2%", "MACD golden cross · 15m", "Price ≥ 125.00", "Volume ≥ 1.25M":
thresholds exactly, `qtyExact` / `moneyExact`; "New headline · BRFUPDN, DJNL"), then "Now …" (`nowText`:
main's measured value, rounded, an indicator's two operands; for news
"Latest: <headline>"), the frequency and the remarks, and
the status (`statusText`), whose room comes first: *Paused*, *Triggered 10:31*, *Delayed 15 min*,
*Waiting for 5 min of data (2:10 left)*, *Outside selected sessions*, *Checking for headlines*, *Not
supported in this version*, and in red *Not monitored: market data line limit*, IB's error, too few bars,
*Delayed data: waits for live data*, no news provider on this login, IB's refusal of the headline check. Statuses come from `useAlertStatuses`: the store's `alertStatuses` (main's event when a
state changes) and, while the list or an edit is open, `getAlertStatuses` every 2 s for current
values, the newer of the two. A row's click edits it (not a newer Tape's alert: `isEditable`), its
switch pauses or resumes it, × deletes it after a danger confirmation listing the
instrument, type, condition, frequency and remarks; the context menu (a `Dropdown` under the row)
also duplicates it and opens its chart. *Delete triggered (n)* deletes the spent one-time alerts
(`isSpent`). Over 8 alerts a *This symbol / All* switch appears. While an alert that is on is not
watched for a reason the user can act on (`isUnwatched`: no line, IB's error, delayed data for a
live-only rule; not while Tape is offline), the top bar's bell dot is red, its tooltip counts them
and it opens on Alerts. The chart draws dashed lines for price-level rules only (`alertLevel`:
price, bid, ask) and lights its bell while the symbol has an alert on.

### Time format

Settings › General › Time format (`settings.appearance.timeFormat`: `'12h'`, the default, or `'24h'`)
decides how every clock time a person reads is written. `src/shared/timeFormat.ts` is the one
formatter, pure and used by both processes:

* `createClock(format, lang)` returns a cached `Clock`: `time(t, { seconds, timeZone, zone, date })`
  for instants ("09:41 AM", "上午 09:41:07", "10/09 04:00 PM ET", "09:41"), `wall('16:00', { zone })` for
  24-hour wall times as IB and the ticket keep them, `range()`, and `parts()` (digits and period apart,
  for the lock screen). 12-hour Chinese puts 上午 / 下午 first; midnight is 12:00 AM / 上午 12:00.
  Hours have two digits in both formats ("09:41 AM", "下午 02:35"), like minutes, seconds and the
  numeric dates people read ("10/09", "2026-10-09"; the Positions tab's event chips, "Earnings
  01/05"), so times line up in columns and keep their width.
  The renderer gets the user's clock with `useClock()` (re-renders on a change, so open views follow it
  live) or `currentClock()` outside React (`i18n/index.ts`). Model functions take the `Clock` as an
  argument; shared helpers that predate it (`orderTiming.ts → timingText`) default to `CLOCK_24H`.
* `parseTypedTime(text, format)` reads what users type in either format ("9:35 AM", "下午 9:35",
  "09:35", "21:35") into 24-hour "HH:MM" (the good-after field stores that and shows it in the chosen
  format). On the 12-hour clock an hour of 1–11 without a leading zero and without AM / PM ("3:55") is
  ambiguous and rejected rather than read as morning. "03:55" reads as 24-hour, the form the ticket
  stores, so on the 12-hour clock (which writes "03:55 PM") the good-after and algo time fields keep a
  typed "03:55" as "3:55" and it fails the same way, with the AM / PM hint (`ticket/timing.ts →
  goodAfterCommit`, applied as the field is typed in and when it is left; the order rules take an algo
  time with a two-digit hour only, `shared/orderRules.ts`). The good-after field does not filter text
  while an IME composes (pinyin for 上午 / 下午). Tables of clock times size the column with
  `timeColumn(clock)` and keep the cells on one line. Native
  `datetime-local` inputs (GTD expiry) follow the OS; texts that echo their value use the clock.
* Stored texts: notification titles and bodies are built once but read later, so their times are
  tokens (`TOKEN_CLOCK` writes "⟦t:<ms>:<flags>⟧"); `resolveTimeTokens` writes them in the current
  format when the bell list draws them and when main shows the OS notification.
* Not affected: the API log (milliseconds) and everything sent to IB.
* The chart (`features/chart`) follows the setting too. Its label functions (`chartMath.ts →
  formatBarTime`, `timeTicks`, `timeAxisLabels`) take a `LabelClock` (the format and language of a
  `Clock`; `PriceChart` passes `useClock()`). Intraday axis ticks and the crosshair chip write every
  clock label with its period ("10:30 AM", "上午 10:30", "07:58:15 PM" on seconds intervals), so a
  label read on its own is never ambiguous; noon is "12:00 PM" / "下午 12:00", and midnight starts a
  day, so it shows the date. Dates, months, quarters and years are the same in both formats. The
  12-hour labels are wider, so `timeTickGap(tf, clock, step)` (the widest clock label of the interval
  plus a clearance, at least `TIME_TICK_GAP`) replaces the fixed gap when picking the tick step and
  thinning ticks; zh and seconds labels thin out to coarser steps. Only clock steps get the wider
  gap: calendar steps (days and longer, and every step of 2 to 4-hour bars) label dates only and keep
  `TIME_TICK_GAP`, so a zoomed-out intraday axis shows the same dates in both formats. The header's
  last-trade time (`shared/sessionQuote.ts → etTime`), the symbol activity panel's order times
  (`timeColumn(clock)`) and its status texts (`orderModel.ts → orderStatusText(o, labels, clock)`:
  "After 09:35 AM ET", "GTD 10/09 04:00 PM ET") use the clock as well. The good-after time is read by
  Portfolio › Orders' `parseGoodAfter`, so IB's UTC form ("20261005-13:35:00") and other zones
  ("… Asia/Shanghai") show the same time as there, and "Modify" loads the ticket with its 24-hour
  US/Eastern time.

## Conventions

* Code, comments and docs are English. Chinese appears only in `zh` message tables.
* Numbers use `src/shared/format.ts` (`f2`, `f0`, `sg`, `pct`, `px`, …) with U+2212 for negatives.
* Clock times people read go through `src/shared/timeFormat.ts` (see *Time format*); `format.ts`'s
  `hms` / `hmsMs` stay for the API log, and IB gets its own 24-hour strings
  (`orderTiming.ts`).
* Instruments are `ContractRef`; use `contractKey()` for map keys and `contractLabel()` for display.
* No border radius anywhere; borders are `box-shadow: inset 0 0 0 1px var(--ln)`.
* Prefer the `.ellipsis` class (`styles/global.css`) for one-line truncation over inline
  `overflow: hidden`: it clips with a small `overflow-clip-margin`, so descenders (g, p, y) and CJK
  glyphs stay whole with tight line-heights such as `font: 13px/1`. Keep some padding between it
  and the inner edge of a scrolling box (the margin can make that box scroll by about 0.2em), and
  do not test it for truncation with `scrollWidth` (see the comment on the class).
* A vertical scroller keeps its scrollbar's room (`ui/scrollGutter.ts`): `...stableGutter`
  (`scrollbar-gutter: stable`) and a right padding written with `lessGutter(n)`, which gives back
  `--sbw`, the width a classic scrollbar takes (macOS with a mouse or "Always", the styled 10px ones
  on Windows / Linux; 0 with overlay scrollbars, kept current at run time). Its content then keeps
  its width when the scrollbar appears (Advanced opening, rows added, a window resized). A header
  outside the scroller reserves the same room so the columns stay aligned; a box that only holds
  such scrollers (the Portfolio page) gets none, or their scrollbars would sit beside an empty strip.
* No npm runtime dependencies: `dependencies` stays empty; renderer libraries are devDependencies
  bundled by Vite.

## Development

```bash
pnpm dev          # Vite dev server + Electron with restart on main/preload changes
pnpm typecheck    # TypeScript 7 (tsc) for node and web projects
pnpm test         # Vitest unit tests (src/**/*.test.ts)
pnpm build        # Production bundles in out/
pnpm dist         # Packaged app via electron-builder (release/)
```

Environment variables for development:

| Variable | Effect |
| --- | --- |
| `TAPE_DEMO=1` | Development builds only: market data (quotes, bars, depth, option chains) comes from a built-in simulator (ignored when packaged) |
| `TAPE_NO_CONNECT=1` | Do not auto-connect on launch |
| `TAPE_CLIENT_ID=<n>` | Override the API client id |
| `TAPE_USER_DATA=<dir>` | Use a separate profile directory |
| `TAPE_OUT=<dir>` | Build into `<dir>` instead of `out` (absolute, or relative to the repository; `main`, `preload` and `renderer` all go there) |
| `TAPE_CAPTURE_DIR`, `TAPE_CAPTURE_STEPS`, `TAPE_CAPTURE_QUIT` | Scripted screenshots, see `src/main/devCapture.ts` |
| `TAPE_FAKE_BIOMETRICS=[touchId:\|windowsHello:]ok\|fail\|cancel\|unavailable` | Fake Touch ID / Windows Hello without a system prompt (ignored when packaged) |
| `TAPE_LIVE_IB=<host:port>` | Runs `src/main/ib/live.test.ts` against a logged-in paper TWS / IB Gateway (with `TAPE_CLIENT_ID`) |
