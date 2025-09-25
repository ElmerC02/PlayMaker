name: Deploy site + backend (root) - playmaker-proxy

on:
  push:
    branches: [ main ]
    paths:
      - "backend/**"
      - "public/**"
      - ".github/workflows/deploy-root.yml"
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      # Debug: confirm folders exist
      - name: Show repo layout
        run: |
          pwd
          ls -la
          echo "---- backend ----"
          ls -la backend || true
          echo "---- public ----"
          ls -la public || true

      - uses: actions/setup-node@v4
        with:
          node-version: "20"

      # IMPORTANT: run npm in backend/
      - name: Install / build / prune (backend)
        working-directory: backend
        run: |
          npm install
          npm run build --if-present
          npm prune --production

      # Deploy the WHOLE repo (root) because server serves ../public
      - name: Deploy to Azure Web App
        uses: azure/webapps-deploy@v3
        with:
          app-name: playmaker-proxy
          slot-name: Production
          publish-profile: ${{ secrets.AZURE_WEBAPP_PUBLISH_PROFILE_PROXY }}
          package: .
