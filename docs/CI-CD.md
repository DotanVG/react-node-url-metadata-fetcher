# Metadata Fetcher: CI/CD

![CI/CD flow for Metadata Fetcher](ci-cd.svg)

> Snapshot: 2026-12-19. Inspected `staging` at `dadd069c56a7`. This page describes the observed process; it does not define new checks or deploy rules.

## What runs and where

### Trigger

- Pull request, staging/main push, or manual workflow dispatch.

### CI · UI + API in parallel

- Node 24: both jobs install and audit production dependencies.
- Backend: Jest/Supertest fixtures. Frontend: lint, Vitest, build and CSP smoke.

### Frontend · Netlify

- Build Frontend and publish Frontend/dist (repo config).

### Backend · Render

- Blueprint targets main: npm ci, npm start and /health.
- Actual provider trigger was not verified.

## Operational notes

Backend tests live under `Backend/tests`; frontend scripts are in `Frontend/package.json`. Provider settings can diverge from the repository, particularly if the Render blueprint is not connected.

Local fixture tests are CI; live-network runtime checks are separate.

## Source of truth

- [`.github/workflows/ci.yml`](https://github.com/DotanVG/react-node-url-metadata-fetcher/blob/staging/.github/workflows/ci.yml)
- [`render.yaml`](https://github.com/DotanVG/react-node-url-metadata-fetcher/blob/staging/render.yaml)
- [GitHub Actions history](https://github.com/DotanVG/react-node-url-metadata-fetcher/actions)
