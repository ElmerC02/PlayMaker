# PlayMaker

PlayMaker is a full-stack sports prediction and digital card collection web application. Users could browse NBA games, make over/under player-stat picks, earn in-app currency, purchase/open card packs, and collect player cards based on gameplay activity.

This repository contains the source code for the project. The finished application was migrated to Microsoft Azure and hosted as a multi-service deployment, but it is no longer actively running.

## Why This Project Matters

Although PlayMaker is presented as a sports game, the project was built around concepts that map directly to IT, networking, cloud, and cybersecurity work:

- Multi-service web architecture
- Public frontend and separate backend API services
- API proxying for third-party data providers
- Environment-based configuration
- CORS allowlisting
- Rate limiting
- Password hashing
- Database-backed user accounts and transactions
- Cloud deployment through Azure App Service
- CI/CD deployment workflows through GitHub Actions
- Secret handling through deployment profiles and environment variables
- Operational troubleshooting across frontend, API, proxy, database, and external API layers

## Resume Positioning

This project is best presented as a cloud-hosted, multi-service web application with security-aware architecture. It demonstrates practical experience with API design, service separation, cloud deployment, secret handling, authentication, and troubleshooting distributed application components.

Example resume summary:

> Built and deployed PlayMaker, a full-stack NBA stats and digital collectibles web application using Node.js, Express, PostgreSQL, Azure App Service, and GitHub Actions; implemented separate frontend, API, and proxy services with CORS controls, rate limiting, password hashing, environment-based secrets, and third-party API integration.

## Project Overview

PlayMaker combines fantasy-style sports predictions with a card-collecting reward system.

The main user flow was:

1. A user signs up or logs in.
2. The app loads NBA game data from an external sports data provider.
3. The user selects a game and makes player-stat picks.
4. Picks are stored in the backend database.
5. Completed games can be checked against real box score data.
6. Users earn PlayCoins and packs.
7. Users open packs and collect player cards in their locker.

## Architecture

The project is separated into three major layers:

### Frontend

Location: `public/`

The frontend is a static HTML, CSS, and JavaScript application. It includes pages for:

- Home and game browsing
- Individual game pages
- Pick submission
- User login and signup
- Account view
- Shop
- Pack opening
- Card locker

The frontend uses `public/js/config.js` to switch between local development endpoints and production-style hosted endpoints.

Local configuration:

- Main API: `http://localhost:5000`
- Sports data proxy: `http://localhost:8080`

Hosted configuration:

- Main API: `https://api.eocyber.net`
- Sports data proxy: `https://proxy.eocyber.net`

### Main Application API

Location: `server/`

The main API is a Node.js and Express service responsible for application data and user actions. It uses PostgreSQL through the `pg` package.

Core responsibilities include:

- User registration and login
- Password hashing with `bcryptjs`
- Pick creation and retrieval
- Wallet and PlayCoin tracking
- Pack purchases
- Pack opening
- User card inventory
- Admin/backfill routes for pick settlement and reward jobs
- Scheduled reward logic with `node-cron`

Security and operational features include:

- CORS origin allowlisting
- Environment-based database configuration
- Server-side API routes for sensitive actions
- Password hashing instead of plaintext password storage
- Admin key support for protected maintenance actions
- Database-backed transaction records for wallet activity

### Sports Data and Odds Proxy

Location: `backend/`

The proxy service is a separate Node.js and Express application. Its role is to keep external API keys off the frontend and provide controlled access to sports data.

It integrates with:

- SportsDataIO for NBA games, players, box scores, injuries, and stats
- The Odds API for player prop data

Proxy responsibilities include:

- Fetching NBA games by date
- Finding the next available game day
- Loading players by team
- Fetching box score data
- Fetching player prop data
- Caching odds data
- Applying request rate limits
- Restricting browser origins through CORS

This design separates public browser traffic from third-party API credentials, which is a common security pattern for web applications.

### Card Assets and Data Pipeline

Location: `cards/` and `public/assets/`

The project includes a large set of digital player card assets and supporting scripts for preparing card metadata. The card-related files support:

- Player card image storage
- CSV generation for player/card metadata
- Mapping players to teams
- Preparing data for database seeding
- Serving card images through the frontend

This part of the project involved managing structured data, file paths, static assets, and backend seed data so the application could connect visual collectibles to database records.

## Database

The project includes database-related files in `db/` and uses PostgreSQL in the deployed backend.

The data model supports:

- Users
- Teams
- Games
- Players
- Picks
- Wallets
- Wallet transactions
- Pack types
- User packs
- Cards
- User card collections
- Reward tracking

Earlier local development included SQLite artifacts, while the hosted version used PostgreSQL through Azure-connected environment configuration.

## Azure Deployment

The finished project was migrated to Microsoft Azure and deployed as multiple Azure App Services:

- `playmaker` for the frontend
- `playmaker-api` for the main application API
- `playmaker-proxy` for the sports data proxy

Deployment was automated with GitHub Actions workflows:

- `.github/workflows/main_playmaker.yml`
- `.github/workflows/main_playmaker-api.yml`
- `.github/workflows/main_playmaker-proxy.yml`

Each workflow packaged the relevant service and deployed it to Azure App Service using Azure publish profile secrets stored in GitHub Actions.

The app is no longer actively hosted, but the repository preserves the source code, deployment workflows, and service structure used for the Azure-hosted version.

## Security-Relevant Features

This project includes several implementation details relevant to networking and cybersecurity:

- CORS allowlists for controlling which origins can call the API services
- Rate limiting on the proxy service to reduce abuse risk
- Server-side API proxying to protect third-party API keys
- Environment variables for secrets and connection strings
- Password hashing with `bcryptjs`
- Separation of frontend, API, proxy, and database responsibilities
- Admin-key pattern for maintenance endpoints
- Database-backed wallet transactions for auditability
- GitHub Actions secrets for deployment credentials

## IT and Networking Concepts Practiced

Building and deploying PlayMaker required working through practical infrastructure and troubleshooting concerns, including:

- HTTP request flow between browser, API, proxy, database, and third-party services
- Cross-origin request handling
- API endpoint testing and debugging
- Cloud application hosting
- CI/CD deployment troubleshooting
- Environment variable management
- Backend service logs
- Database connection troubleshooting
- External API integration failures
- Separating public and private service responsibilities

## Technologies Used

- HTML
- CSS
- JavaScript
- Node.js
- Express
- PostgreSQL
- SQLite during early/local development
- GitHub Actions
- Azure App Service
- SportsDataIO API
- The Odds API
- `bcryptjs`
- `cors`
- `express-rate-limit`
- `node-cron`
- `pg`

## AI-Assisted Development

This project was built with significant AI coding assistance. I used AI as a development partner to help generate code, debug issues, connect services, and iterate on implementation details.

My role was to guide the project direction, define the product behavior, test and troubleshoot the application, connect the frontend/backend/API layers, migrate the finished project to Azure, and make architecture and deployment decisions.

This project helped me gain hands-on experience with the kind of real-world system behavior that matters in IT and cybersecurity: services communicating over HTTP, secrets needing protection, APIs needing controls, deployments needing reliable configuration, and logs/errors needing to be traced across multiple components.

## Current Status

This repository is maintained as a portfolio and learning project. The production Azure-hosted version is no longer running, but the source code and deployment structure remain available for review.
