# Deploying SmartFill on Hostinger (Node.js)

The Chrome extension runs in the browser. It is not hosted on Hostinger.
Hostinger runs the Node.js sync API (`server.js`) and the MySQL database. The extension's dashboard calls the API to push and pull profiles and compatibility reports.

```
Chrome extension --HTTPS + Bearer token--> https://YOURDOMAIN/api/sync --> Node.js (server.js) --> Hostinger MySQL
```

**Hosting requirement:** Node.js apps need a Hostinger **Business** or **Cloud** web-hosting plan, or a **VPS**. The Premium/Single plans can't run Node.js. On those plans, use the PHP backend in `backend/hostinger-php/` instead.

## 1. Create the MySQL database
1. In hPanel, open **Databases → MySQL Databases**.
2. Create a database, a user and a password, and write them down. Hostinger adds a prefix to each one, for example `u123456789_smartfill`.
3. You don't need to import a schema. The API creates its tables on the first request. `schema.sql` is in the build output if you want to import it in phpMyAdmin anyway.

## 2. Build the package (on your PC)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-hostinger.ps1 `
  -Domain api.YOURDOMAIN.com `
  -DbName u123456789_smartfill -DbUser u123456789_smartfill -DbPass "your-db-password"
```
- `-Domain` is the domain or subdomain the Node app will run on. A separate subdomain such as `api.yourdomain.com` is the simplest choice.
- `-DbHost` defaults to `localhost`. If the database connection fails later, see the troubleshooting table in step 4.

The script creates these files in `dist\`:

| File | Use |
|---|---|
| `hostinger-node\smartfill-node-api.zip` | The Node app: `server.js`, `package.json`, the backend code and a `.env` with your DB credentials and a random API token |
| `hostinger-node\API_TOKEN.txt` | The API URL, the token, and all the environment variables |
| `smartfill-extension\` and `smartfill-extension.zip` | The production extension, already pointed at `https://<Domain>/api/sync` |

## 3A. Deploy on Business or Cloud hosting (hPanel Node.js app)
1. In hPanel, go to **Websites → Add website → Node.js Apps** and choose the domain or subdomain.
2. Choose **Upload your website files** and upload `smartfill-node-api.zip`. The other option is to connect a GitHub repo that contains the same files.
3. Fill in the build settings:
   - **Framework:** Other / Express
   - **Node version:** 18, 20 or 22
   - **Entry file:** `server.js`
   - **Install command:** `npm install`
   - **Start command:** `npm start`
4. **Environment variables:** the `.env` in the zip already has these values. If hPanel asks for them, copy them from `API_TOKEN.txt`: `NODE_ENV`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS`, `SMARTFILL_API_TOKEN`, `ALLOW_LOCAL_EXTENSION_SYNC=false`. Do not set `PORT`, because Hostinger sets it.
5. Click **Deploy** and check that SSL is active for the domain.

## 3B. Deploy on a VPS (Ubuntu)
```bash
# one-time setup
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx unzip
sudo npm i -g pm2

# app
mkdir -p ~/smartfill && cd ~/smartfill
unzip ~/smartfill-node-api.zip          # upload it first with scp
npm install --omit=dev
PORT=3000 pm2 start server.js --name smartfill-api
pm2 save && pm2 startup
```
Then set up Nginx as a reverse proxy with HTTPS. Put this in `/etc/nginx/sites-available/smartfill`:
```nginx
server {
  server_name api.YOURDOMAIN.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
    client_max_body_size 3m;
  }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/smartfill /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d api.YOURDOMAIN.com
```
On a VPS, MySQL runs either on the VPS itself or as a Hostinger remote database. Set `DB_HOST` to match.

## 4. Check the API
```powershell
curl.exe https://api.YOURDOMAIN.com/
curl.exe -H "Authorization: Bearer YOUR_TOKEN" "https://api.YOURDOMAIN.com/api/sync?resource=health"
```
The second command should return:
```json
{"ok":true,"database":"connected (u123..._smartfill)","timestamp":"..."}
```
Also run the second command without the `Authorization` header. It must return **401 Unauthorized**.

| Response | Fix |
|---|---|
| `Unauthorized` with the token included | The token doesn't match `SMARTFILL_API_TOKEN`. On a VPS, also check that Nginx passes the `Authorization` header. |
| `Database sync error` | Check the server log (hPanel app logs, or `pm2 logs smartfill-api`). If `DB_HOST=localhost` fails, set it to the MySQL hostname shown in hPanel (for example `srvXXXX.hstgr.io`) and allow the server under **Databases → Remote MySQL**. |
| `SMARTFILL_API_TOKEN is not configured` | The `.env` or environment variables were not picked up. Set them in hPanel. |
| 502 / 503 | The app didn't start. Check that the entry file is `server.js` and read the build logs. |

## 5. Install and connect the extension
1. Open Chrome, go to `chrome://extensions`, and turn on **Developer mode**.
2. Click **Load unpacked** and select `dist\smartfill-extension`.
3. Open the extension's **Dashboard**, then the **Database Sync** tab.
   - **API URL:** `https://api.YOURDOMAIN.com/api/sync`
   - **Token:** the token from `API_TOKEN.txt`
4. Click **Test Connection**, then **Push**.

To publish on the Chrome Web Store, upload `dist\smartfill-extension.zip` in the Developer Dashboard. Registration costs a one-time $5 fee.

## Security notes
- In production, `ALLOW_LOCAL_EXTENSION_SYNC` is ignored. Behind Hostinger's proxy every request appears to come from 127.0.0.1, so allowing local access would let anyone skip the token.
- Do not commit `.env`, `dist\` or `API_TOKEN.txt`. All three are already in `.gitignore`.
- Anyone with the token can read and replace all synced profiles. Share it only with trusted users.
- To change the token, update `SMARTFILL_API_TOKEN`, restart the app, and update the token in every extension's Dashboard.
