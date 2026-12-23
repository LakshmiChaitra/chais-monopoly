# Chai's Monopoly

**Chai's Monopoly** is an original Indian company-trading game for 2–8 players. Players join from their own browsers using a room code. Matches run for 8, 12, or 16 rounds with Blitz, Classic, or Relaxed decision timers.

Buy Indian companies, upgrade your holdings, trade with other players, and bid in live auctions. Vote on the next headline, use a once-per-match Route Pass to choose a landing, and earn cash by completing business goals. Hosts can open a rematch with the same room link. On a Chai Break space, pocket a guaranteed payout or roll for a bigger reward. Pay bail or sit out a turn in Central Jail, bet in-game rupees at Goa Casino, and borrow from the bank when cash runs low. Room chat works in the lobby and during play.

## Host a match on GitHub

Open [a Codespace for this repository](https://codespaces.new/LakshmiChaitra/chais-monopoly?quickstart=1). The game server starts automatically. In the Codespace's **Ports** tab, set port **4310** to **Public** and open the forwarded address. Create a room there and share the room link with your group.

The play link works while the Codespace is running. If it stops, resume the Codespace and set the game port to Public again. Room data stays in the Codespace's `data/` directory for as long as the Codespace exists.

## Run locally

Requires Node.js 22.13 or newer. No packages to install.

```sh
npm start
```

Open [http://localhost:4310](http://localhost:4310) to test the game on your computer.

Set `PORT` to change the listening port, `BIND_HOST` to restrict the listening address, and `GAME_DB` to point to a persistent SQLite file. The default database is `data/rooms.sqlite`.

Run the game rules tests with `npm test`.
