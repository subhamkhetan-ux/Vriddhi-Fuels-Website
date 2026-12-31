# Decamp

An original contract-rummy card game for 2 to 6 people, each on their own phone.
Climb ten camps before anyone else. The rules are in the app under **How to play**.

## Playing

1. Open `/decamp/`, enter a name and tap **Start a new room**.
2. **Send invite link** (WhatsApp works well). Friends open it and type a name.
3. Add computer players if you like, then **Start the climb**.

The room creator's phone is the dealer, so it must keep Decamp open on screen. If it
closes, the game waits and carries on when they reopen the link. If a friend has to go,
the creator can tap their name and let the computer play until they return.

## How it works

- No login, database or key. The dealer's browser holds the game (saved in its
  `localStorage`) and sends each player only their own hand.
- Messages are AES-GCM encrypted with a key from the invite link and passed through the
  public MQTT relays in `config.js`, all at once. These are free services with no uptime
  promise; put your own `wss://` relay there if you want one.
- Anyone with the invite link can join before the climb starts. It is built for friends:
  someone technical on the dealer's phone could look at the cards.

| File | What it does |
|---|---|
| `js/engine.js` | Deck, camps, rules, scoring, computer player (pure, tested) |
| `js/room.js` | Dealer and guest roles, saving, resending lost moves |
| `js/net.js` | Encryption and relays |
| `js/app.js`, `style.css` | Screens |
| `vendor/` | MQTT.js 5.18.1 (MIT); Lilita One and Baloo 2 fonts (OFL) |

Tests: `node --test 'tests/decamp_web/*.test.mjs'`
