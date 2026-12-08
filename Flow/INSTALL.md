# Installing Infohub

The plugin is installed from a release zip. It is **unsigned**, so Grafana only loads it when it is named in `allow_loading_unsigned_plugins`, and it needs a self-hosted Grafana: Grafana Cloud does not load unsigned plugins.

## From a release zip

1. Unzip the archive into Grafana's plugins directory, so the result is `<plugins>/flowsoftware-infohub-datasource/plugin.json`.
   The plugins directory is `/var/lib/grafana/plugins` on Linux packages and Docker, and `<Grafana install>\data\plugins` on Windows.
2. Allow the unsigned plugin in `grafana.ini`:

   ```ini
   [plugins]
   allow_loading_unsigned_plugins = flowsoftware-infohub-datasource
   ```

   or with the environment variable `GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=flowsoftware-infohub-datasource`.
3. Restart Grafana.

## Add the data source

Add a data source of type **Infohub**. Enter the Flow Bootstrap **Host** (and **Port**, if not 4501), the Flow **Instance ID**, and a server token from Flow Config, then select **Save & test**. The data source's **Dashboards** tab offers example dashboards to import.
