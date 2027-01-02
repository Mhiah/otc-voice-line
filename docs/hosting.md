# Hosting

**Nothing is hosted yet.** This explains the choice and the steps. Prices were read from the providers' own pages on 2 January 2027, and can change.

## What the line needs

- A server that never sleeps. A phone call cannot wait a minute for one to wake up.
- Live connections that stay open for a 10 minute call.
- A small disk that survives restarts, for promised call backs.
- To run near Twilio, which is in Virginia, USA.

## Render or Fly.io

| | Render | Fly.io |
| --- | --- | --- |
| Smallest suitable server, per month | [$7.00](https://render.com/pricing), 512 MB | [$3.69](https://docs.fly.io/about/pricing), 512 MB |
| 1 GB disk, per month | $0.25 | $0.15 |
| **Total per month** | **$7.25** | **$3.84**, possibly nothing: [$5 of use is free each month](https://docs.fly.io/about/free-plan) once a card is added |
| Without a card | The free server [sleeps after 15 minutes and has no disk](https://render.com/docs/free) | The server is [stopped after 5 minutes](https://docs.fly.io/about/free-plan) |
| How new code gets there | Taken from GitHub, after the checks pass | A command from a computer, or an extra GitHub job holding a Fly key |
| Knows which commit it runs | Yes, given by Render | No, we would have to add it |
| Closest to Nigeria | Frankfurt | London or Frankfurt. [Johannesburg closes in 2027](https://docs.fly.io/reference/regions) |
| Live connections | [No time limit](https://render.com/docs/websocket) | No limit found in its docs. It would need testing |
| A new version | Down for [a few seconds](https://render.com/docs/disks), because of the disk | Also down briefly, for the same reason |

**Choice: Render.** It costs about $3.40 more a month. In return it only deploys code that passed every check, and it tells the server its own commit, which the line reads out and judges can compare. Fly.io is the better pick if cost matters most. It would need a container file, a `fly.toml` and a deploy job.

Virginia is used and not Europe because the caller's voice goes to Twilio first. Only text travels between Twilio and this server.

## Setting it up on Render

You need a Render account, a payment card, and a Twilio account that has been upgraded.

1. In Render, choose **New > Blueprint** and pick this repository. Render reads [render.yaml](../render.yaml).
2. Fill in what it asks for. `TWILIO_AUTH_TOKEN` is required. Anything else can be added later under **Environment**, and the line does not offer what it cannot do. If Render will not accept a blank, type a space and clear it afterwards.
3. Wait for the address, such as `https://otc-voice-line.onrender.com`. Render may add letters if the name is taken.
4. In Twilio, set the phone number's **A call comes in** to that address followed by `/voice`, as a POST.
5. For the browser page, create a TwiML App with the same address, and a Standard API key.
6. Check it from your computer:

   ```bash
   npm run check:live -- https://otc-voice-line.onrender.com
   ```

7. Ring the number. The command above cannot prove that a real call works.

`CHECK_BACK_KEY` is made by Render. Do not change it: promised call backs cannot be read without it, and the server will refuse to start.

## Once it is running

- **A new version ends the calls in progress.** The disk means the old server stops before the new one starts. Twilio tries to reconnect, and the call starts again from the beginning. Do not deploy while someone is calling.
- **After the submission deadline, turn off Auto-Deploy** in Render's settings, so the live line cannot change during judging.
- **Render does maintenance** on paid servers, usually no more than [once every three months](https://render.com/docs/platform-maintenance), with notice. It can take a few minutes with a disk, so move the date if it falls during judging.
- **If the health check fails for 60 seconds,** Render [restarts the server](https://render.com/docs/health-checks).
- **Backups:** Render copies the disk each day and keeps it for [7 days](https://render.com/docs/disks). So a deleted call-back record can remain, encrypted, in a copy for up to 7 more days.
- **Logs** hold outcomes only, never a number or anything said.
