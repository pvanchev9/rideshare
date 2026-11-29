# 🚗 Rideshare

**Rideshare** is a full-stack ridesharing web application that connects drivers and passengers for shared trips across North Macedonia. This version was prepared as a homework project.

---

## 💡 Project Overview

Rideshare aims to make intercity travel in Macedonia more efficient, affordable, and environmentally friendly.  
The platform allows users to:

- Create and publish **ride offers**
- Search for **available rides** by route and date
- **Book seats** in shared trips
- Manage rides through a **rides page**
- Verify users with **email authentication**
- View ride details, pickup locations, and trip history

---

## 🧱 Tech Stack

**Frontend:**
- React 19 + Vite
- Bootstrap  
- Axios  

**Backend:**
- Node.js (Express.js)  
- MySQL (via mysql2)

**Other Tools:**
- JWT Authentication  
- Bcrypt for password hashing  
- RESTful API architecture  
- Docker (for deployment)  

---

## 🧩 Features

- 🔐 Secure JWT-based authentication  
- 👥 Role-based system for drivers and passengers  
- 📅 Trip scheduling with date and location filters  
- 💾 Persistent data storage with MySQL (mysql2)  
- 🧭 Clean and responsive UI built with React  
- 🔄 RESTful API design for scalability  

---

## 📦 Postman Collection

A Postman collection is included for easy API testing:

`postman/RideShare.postman_collection.json`

You can **import this JSON file into Postman** to quickly test all endpoints.

## Development

This repository contains two npm projects. It requires Node.js 20.19 or later.

1. Copy [`.env.example`](.env.example) to `.env` and provide the backend credentials.
2. Copy [`client/.env.example`](client/.env.example) to `client/.env` and provide the public browser configuration.
3. Run `npm install` in the repository root and in `client/`.
4. Start the API with `npm run dev`, and the frontend with `npm run dev --prefix client`.

The frontend uses Vite. Its public environment variables must begin with `VITE_`; the previous `REACT_APP_` variable names are no longer read.

## Docker (local)

Run the complete local stack with Docker Desktop / OrbStack running:

```bash
docker compose up --build
```

The web app is available at [http://localhost:3000](http://localhost:3000), the API at [http://localhost:3001](http://localhost:3001), and MySQL at `localhost:3306`. On the first start, MySQL creates an empty `rideshare` database and applies every SQL file in [`app/migrations`](app/migrations), in order. This includes the shared-account and ride-chat migrations, plus seed locations for Skopje, Tetovo, Bitola, and Ohrid.

Register a passenger and driver through the app to create local test accounts. To discard the local database and initialize a brand-new one (including the seed locations), run:

```bash
docker compose down -v
docker compose up --build
```

The database credentials and JWT secret have local-only defaults in [`docker-compose.yml`](docker-compose.yml). Override them with a root `.env` file before exposing the stack outside your machine.

## Payments and wallet

Online rides are paid from the passenger's wallet with a 20% service fee, and cash rides charge a 40 MKD fee per seat. Wallet top-ups need `PAY_CLIENT_ID` and `PAY_STORE_KEY` from Halkbank; without them, the API answers that card payments are unavailable. Existing databases need [`app/migrations/004-wallet-payments.sql`](app/migrations/004-wallet-payments.sql), run once.

The reservation and payment tests need a disposable MySQL server: `TEST_DB_PORT=<port> TEST_DB_PASSWORD=<password> npm test`.

## Account migration

Ride chat is available in the Messages tab. Apply the chat
migration after the account migration; see [chat rollout and API notes](app/migrations/CHAT.md).

The app now has one login identity with optional passenger and driver profiles. Before deploying this change, back up the database and run [`app/migrations/001-single-user-accounts.sql`](app/migrations/001-single-user-accounts.sql). Existing ride and reservation history is preserved. If a legacy user had different passwords for the same email, the passenger password becomes the shared password; they can reset it after migration.
