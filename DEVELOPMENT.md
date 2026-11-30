## Publishing Odyssey
* Update the package version in `package.json` and commit the change to the `main` branch. The version number must be higher than the previous version number, and must follow semantic versioning (e.g. 1.2.3).
* If automatic publishing isn't working, confirm the existence of a non-expired personal access token at https://dev.azure.com/yourusername/_usersSettings/tokens, e.g. https://dev.azure.com/misback/_usersSettings/tokens, and make sure this token is configured as a secret in the GitHub repository settings (Settings -> Secrets and variables -> Actions -> New repository secret). See .github/workflows/extension-publish.yml for the name of the secret.
* See documentation at https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publishing-extensions

## Managing Odyssey on the VSCode Marketplace
* You need to be a member of the `herbie-fp` organization on the VSCode Marketplace. Current members are Edward Misback (Owner) and Zachary Tatlock (Owner) (UW members are usually associated with UW Microsoft account, e.g. misback@uw.edu).
* Go to https://marketplace.visualstudio.com/manage/publishers/herbie-fp
* Owners can manage the extension and add other members.

## Setting up Odyssey on the FPBench server
* See the README in the `server` directory.
