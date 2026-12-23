# Family Map

A private map of where your family was last. Each family runs its own copy, on its own free Vercel account, with its own passwords. Nothing is sent to anyone else's copy.

[![Deploy to Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FsBranha%2FFamily-Map-Kit&project-name=our-family-map&repository-name=our-family-map&env=SETUP_PASSWORD&envDescription=Make%20up%20a%20password%20of%208%20or%20more%20characters.%20You%20use%20it%20once%2C%20to%20choose%20your%20real%20passwords.&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D)

## Set it up (about 10 minutes)

1. Tap the button. Sign in to Vercel or make a free Hobby account, and connect a free GitHub account. Keep your copy private.
2. When it asks for `SETUP_PASSWORD`, make one up (8 characters or more). You use it once.
3. Let it create a **Blob** store and keep it **private**.
4. Tap **Deploy**, then open your new site.
5. Sign in with the setup password. Choose an admin password for you and a family password to share.
6. Open **Add or remove people**, add each person, and send each one their own invite link.

**Android:** open the invite link, install the app, tap **Connect the app**, and set location to **Allow all the time**.

**iPhone:** open the invite link in Safari and follow the steps for the free OwnTracks app. One button fills in its settings, and it checks in by itself.

## Good to know

- The site keeps only each person's last spot. The Android app also keeps a trail on the phone itself ("Where I've been"). It is never sent anywhere, and can be turned off or erased there.
- Family sign-ins can only look. The admin adds people, places and alerts.
- Lost the admin password? Change `SETUP_PASSWORD` in your Vercel project settings, redeploy, and sign in with the new one.
- Tornado warnings and "nothing for a day" alerts need a timer that calls your map every couple of minutes. The admin panel shows the exact command under **Storm and quiet-phone checks**. Tornado warnings cover the United States, come from the National Weather Service, and go by the last spot on the map, so don't count on them as your only warning.
- To name the nearest road and guess the drive home, the map looks up the bare spot (never a name) with OpenStreetMap services, only while someone has the map open.
- Google streets and satellite are optional and need your own Google Maps key and billing account. The steps are on the map under **Google Maps and satellite**.
- Vercel's free plan allows 2,000 saves a month. The map slows down before it gets there.

Map data © OpenStreetMap contributors. Building shapes (United States) from FEMA USA Structures. Uses [Leaflet](https://leafletjs.com).
