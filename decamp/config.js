// Decamp settings. There is no account, database or key: phones pass encrypted
// messages to each other through these free public MQTT relays. All of them are
// used at once, so the game keeps working while any one is up. To use a private
// relay instead, replace the list with its wss:// address.
window.DECAMP_CONFIG = {
  RELAYS: [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://test.mosquitto.org:8081/mqtt",
  ],
};
