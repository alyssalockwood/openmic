# Open Mic Night

A live queue for open mic nights. The host runs the show from a phone, a laptop shows the lineup on the projector, and the audience scans a QR code to sign up or find the artists.

## Host guide

1. **On your phone number**, open the site and tap **Create room**. Your phone is now the remote.
2. **On the laptop**, open the same site, enter the 4-letter code and choose **Show on projector**. Connect the HDMI cord and click **Full screen**. This page has no controls, so mirroring is safe.
3. **Run the show:** tap **Start**, then **Next** after each act.
   - Drag the lines beside a name to reorder.
   - Tap **⋯** to skip, edit or remove someone. Removing offers an Undo.
   - **Add performer** is for people without a phone.
4. **At the end**, open **Room settings** and tap **End the show**. The lineup stays up for 24 hours, then everything is deleted.

Good to know:

- Use one browser for the whole night, and not a private tab. For a backup, use **Room settings → Copy private host link**. Anyone with that link can control the show.
- Created the room on the laptop? Use **Move control to my phone** *before* connecting the projector.
- Performers can edit or remove themselves from the phone they signed up with. Otherwise, the host can do it.
- A room left open ends by itself after 12 hours without activity.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 26.

```sh
npm install
npm start
```

Open http://localhost:3000. Phones on the same Wi-Fi can scan the QR code, if your firewall allows it.

```sh
npm test              # rules, permissions, expiry
npm run test:browser  # a full show in Google Chrome
```

## Put it online with Render

1. Push this folder to a GitHub repository.
2. In [Render](https://dashboard.render.com), choose **New → Blueprint** and pick the repository. `render.yaml` sets up the rest.
3. Open the `onrender.com` address it gives you.

Don't use the free plan for a real show: it sleeps when idle and loses its data. Avoid deploying during a show, since the site is briefly offline while it restarts. The queue is kept, and pages reconnect on their own.

| Setting | Purpose |
|---|---|
| `DATA_DIR` | Folder for the database. Must be on the disk (`/data` on Render). |
| `PUBLIC_URL` | Optional. Fixed address for QR codes, such as `https://openmic.example.com`. |

## Christmas theme

The holiday look lives in `public/christmas.css` and `public/christmas/`. To go back to the regular look, delete the `christmas.css` line from each of the five HTML files in `public/`.

## How it's built

One Express server with a SQLite file, and plain HTML, CSS and JavaScript pages in `public/`. Queue rules are in `server/rooms.js`, link and text checks in `server/validate.js`, and live updates in `server/live.js`. Run only one copy of the server: live updates and the database aren't shared between copies.
