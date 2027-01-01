// The stand-in for the payment gateway as the third server of the browser suite (the real one is never called). The app reaches it as
// "localhost" and the browser goes there to pay, so the way back to the app on 127.0.0.1 is a post from another site, as it is for real.
import { startGatewayServer } from "@newage/core/payments-test-support";
import type { RequestListener } from "node:http";
import { GATEWAY_PORT, SESSION_SECRET } from "./env";

void startGatewayServer({ seed: SESSION_SECRET, port: GATEWAY_PORT }).then(({ server, fake, url }) => {
  const [handle] = server.listeners("request") as RequestListener[];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    // A spec makes the gateway unreachable: /__ctl/down?on=1.
    const at = new URL(req.url ?? "/", url);
    if (at.pathname !== "/__ctl/down") return handle!(req, res);
    fake.down(at.searchParams.get("on") === "1");
    res.writeHead(200).end("ok");
  });
  console.log(`gateway stand-in on ${url}`);
});
