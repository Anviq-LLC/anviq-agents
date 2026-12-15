# Windows downloads

The `release-windows` workflow runs from `main` and builds Windows independently of the
versioned desktop release. Choose the channel when you run it.

- **GitHub preview.** Select `github`. The run produces an unsigned x64 installer. Check
  **Publish the unsigned GitHub installer as a prerelease** to attach it to GitHub Releases.
  Windows may warn or block installation. To update, download the newer installer.
- **Microsoft Store.** Reserve the product name in the organization's [Partner Center](https://partner.microsoft.com/dashboard).
  Copy **Package/Identity/Name**, **Package/Identity/Publisher**, and **PublisherDisplayName**
  from the product's identity page into repository Actions variables `STORE_IDENTITY_NAME`,
  `STORE_PUBLISHER` and `STORE_PUBLISHER_DISPLAY_NAME`, respectively. Select `store`, download
  the `windows-store` artifact, and upload the MSIX in the product's Store submission. Microsoft
  signs it after certification and delivers Store updates. Increase the desktop version before
  submitting a new Store version.

Neither channel uses the desktop auto-update feed. Each branded repository uses its own
product identity and builds its own installer.
