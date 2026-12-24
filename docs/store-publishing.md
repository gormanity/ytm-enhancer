# Automatic store updates

After setup, creating a new GitHub release through the existing version tag
workflow submits the Chrome, Edge, and Firefox ZIPs for review. Each job checks
the downloaded package against the build checksum and tagged manifest version.
An existing release rebuild skips store submissions. Keep each version higher
than the version already submitted to any store.

The release job calls a local copy of `submit-extension.yml` for each enabled
store. Keep that file and `scripts/publish-store.ts` identical across extension
repositories. The caller grants read-only repository access and only Chrome gets
permission to request a GitHub identity token. Store jobs use official APIs.
They never launch Chrome or access a dashboard profile.

For an offline check, put the ZIP in `releases/` and run the following from the
repository root with Node 24 and the expected SHA-256 from the build.

```sh
ASSET=ytm-enhancer-1.2.3-chrome.zip GITHUB_REF_NAME=v1.2.3 \
  PACKAGE_SHA256="$expected_sha256" node scripts/publish-store.ts chrome --verify
```

## One-time setup

Use existing published items. Complete the store listing and privacy disclosures
in each dashboard first. Check for outstanding drafts before enabling
automation. Publishing can include pending dashboard edits.

In
[GitHub environments](https://github.com/gormanity/ytm-enhancer/settings/environments)
create `chrome-store`, `edge-store`, and `firefox-store`. Restrict deployments
to tags matching `v*` and restrict creation of those tags to trusted release
maintainers. Use environment variables for the IDs below. Enable each store
separately with a **repository** variable under
[Actions variables](https://github.com/gormanity/ytm-enhancer/settings/variables/actions)
after configuring that store. An unset flag skips the corresponding job.

### Chrome Web Store

1. Enable the Chrome Web Store API and IAM Service Account Credentials API in
   Google Cloud. Create a dedicated service account and
   [link its email to the Chrome publisher](https://developer.chrome.com/docs/webstore/service-accounts).
   This grants access across that publisher's items.
2. Configure
   [Workload Identity Federation through a service account](https://github.com/google-github-actions/auth#workload-identity-federation-through-a-service-account)
   for GitHub Actions. Use the GitHub issuer, map
   `google.subject=assertion.sub`, and restrict the provider with this condition
   for this repository.

   ```text
   assertion.repository_id == '1167344963' &&
   assertion.event_name == 'push' &&
   assertion.ref.startsWith('refs/tags/v') &&
   assertion.workflow_ref == 'gormanity/ytm-enhancer/.github/workflows/release.yml@' + assertion.ref &&
   assertion.sub == 'repo:gormanity/ytm-enhancer:environment:chrome-store'
   ```

   Grant `roles/iam.workloadIdentityUser` on the service account to the pool
   subject `repo:gormanity/ytm-enhancer:environment:chrome-store`. Use a
   dedicated pool. No downloaded service account key is needed.

3. Set these variables in `chrome-store`.

   | Variable                 | Value                                                                                                                                       |
   | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
   | `CHROME_WIF_PROVIDER`    | Full provider name starting with `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/` and ending with `/providers/PROVIDER_ID` |
   | `CHROME_SERVICE_ACCOUNT` | Linked service account email                                                                                                                |
   | `CHROME_PUBLISHER_ID`    | Publisher ID from the Chrome Web Store dashboard                                                                                            |
   | `CHROME_EXTENSION_ID`    | Published Chrome Web Store item ID                                                                                                          |

4. Set repository variable `CHROME_STORE_ENABLED` to `true`.

### Microsoft Edge Add-ons

1. Open
   [Partner Center's Publish API settings](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/api/using-addons-api)
   and generate v1.1 credentials for the publisher.
2. In `edge-store`, save the API key as the **environment secret**
   `EDGE_API_KEY`. Set environment variables `EDGE_CLIENT_ID` to the Publish API
   client ID and `EDGE_PRODUCT_ID` to the product GUID from Extension overview.
   The public Edge listing ID is different.
3. Set repository variable `EDGE_STORE_ENABLED` to `true`. Rotate the secret
   when the Partner Center credential expires.

### Firefox Add-ons

Use an existing listed AMO add-on. In `firefox-store`, set the variable
`FIREFOX_ADDON_ID` to the manifest Gecko ID. Save the
[AMO API credentials](https://addons.mozilla.org/developers/addon/api/key/) as
environment secrets `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`.

The [AMO API](https://mozilla.github.io/addons-server/topics/api/addons.html)
receives the exact release ZIP for validation. If valid, the version request
also sends a ZIP of **all tracked files in the tagged commit** produced by
`git archive` for Mozilla review. Review that archive and ensure it includes
[reproducible build instructions](https://extensionworkshop.com/documentation/publish/source-code-submission/)
before setting the repository variable `FIREFOX_STORE_ENABLED` to `true`.
Listing copy stays under manual control.

## Operating the workflow

- Complete smoke testing and review any listing changes before pushing the
  release tag. Avoid overlapping releases while a submission is pending.
- Check the enabled store jobs in
  [Release runs](https://github.com/gormanity/ytm-enhancer/actions/workflows/release.yml).
  A green submission means the API accepted it. Review and public rollout are
  controlled by each store.
- For failures, check the store's draft and review status first. If the
  submission was not accepted, fix the issue and use **Re-run failed jobs** on
  the original run. Re-running the entire workflow skips the store jobs because
  the GitHub release already exists. A changed ZIP needs a new version.
- To pause future submissions, set the corresponding repository variable to
  `false`. This does not cancel a pending review.
