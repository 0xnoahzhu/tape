# Tape

A desktop trading client for [Interactive Brokers](https://www.interactivebrokers.com). Tape connects to
**TWS** or **IB Gateway** on your computer, so your login, two-factor authentication and market data stay
with IBKR's own software. Tape never asks for or stores your IBKR credentials.

- **Portfolio**: account summary, positions, working orders and today's trades.
- **Trade**: charts with indicators, an order ticket with bracket and conditional orders, Level 2 and option chains.
- **Watchlists and alerts**: price, indicator and news alerts as system notifications.
- **Safety**: every order is reviewed before it is sent, LIVE / PAPER always in view, a PIN / Touch ID lock screen.
- **Local data**: watchlists, alerts and notifications live in a folder you choose.
- English and 中文, light and dark themes.

## Install

Download the `.dmg` from [Releases](https://github.com/0xnoahzhu/tape/releases/latest) (macOS, Apple
Silicon), open it and drag Tape to Applications. Tape updates itself (*Settings › About*).

## Set up IB Gateway / TWS

In IB Gateway open *Configure › Settings › API › Settings* (TWS: *Global Configuration › API › Settings*):

- **Socket port**: IB Gateway **4002** paper / **4001** live, TWS **7497** / **7496**. Enter the same port in
  Tape's *Settings › Connection*.
- **Read-Only API**: off, or IBKR rejects every order.
- TWS only: turn on **Enable ActiveX and Socket Clients**.

## Docs

- [User guide](docs/GUIDE.md): every feature, IBKR settings and errors, data on disk, the lock screen
- [Development](docs/DEVELOPMENT.md): build, run and package
- [Architecture](docs/ARCHITECTURE.md): how the code works

```bash
pnpm install
pnpm dev
```

## License

[Apache License 2.0](LICENSE)
