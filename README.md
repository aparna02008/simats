# ReverseMarket (PWA)

    npm install
    npm start        # http://localhost:3000

## Data
Accounts, requirements, offers, chats and notifications are saved to `data.json` (atomic writes).
Set `DATA_DIR` to a persistent disk path when deploying (e.g. Render disk mounted at /data, DATA_DIR=/data).
Passwords are stored as salted scrypt hashes; sessions are signed HttpOnly cookies.

## Deploy (Render)
Build: `npm install` · Start: `npm start` · add a Disk at /data and env DATA_DIR=/data.
