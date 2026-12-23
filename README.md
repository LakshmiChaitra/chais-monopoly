# Chai's Monopoly

**High Street Rush** is an original UK property-trading game for 4–8 friends. Players join from their own browsers using a room code. Matches run for 8, 12, or 16 rounds.

Buy streets, upgrade properties, trade with other players, and bid in live auctions. Every even round brings a headline that changes the rules. On a Big Break space, pocket a guaranteed payout or roll for a bigger reward.

## Run locally

Requires Node.js 22.13 or newer. No packages to install.

```sh
npm start
```

Open [http://localhost:4310](http://localhost:4310), create a room, and share the room link with your group. For friends outside your network, run the server on an HTTPS-enabled Node.js host or share it through an HTTPS tunnel.

Set `PORT` to change the listening port, `BIND_HOST` to restrict the listening address, and `GAME_DB` to point to a persistent SQLite file. The default database is `data/rooms.sqlite`.

Run the game rules tests with `npm test`.
