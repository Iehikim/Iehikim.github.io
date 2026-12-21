# Visitor counter

The "Visitors" panel on the home page asks this Cloudflare Worker to count each visit and
draws the numbers it sends back (`assets/js/visitors.js`).

- `POST /hit` counts the visit, once per visitor per calendar day (Europe/Stockholm), and returns the statistics.
- `GET /stats` returns them without counting.

A visitor is recognised within one day by a hash of their IP address and browser, salted with
a random value that is replaced every day; earlier hashes and salts are deleted. No IP address,
cookie or other identifier is kept: only the number of visitors per day and per country.
Visits are counted only from https://iehikim.github.io, and common bots are skipped.

## Deploy

Cloudflare dashboard → Workers & Pages → Create application → Import a repository →
`Iehikim/Iehikim.github.io`, with **Root directory** `counter` (the project name must stay
`iehikim-visitors`). Every push that changes this folder redeploys it. Then put the Worker's
address in `visitors_api` in `_config.yml`.

## Run locally

    npm install
    npx wrangler dev --var SITE_ORIGIN:http://127.0.0.1:4000
