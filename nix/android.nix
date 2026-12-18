{
  pkgs,
  pnpmConfigHook10,
  pnpmDeps,
  src,
}:
let
  inherit (pkgs) lib;
  gradle = pkgs.gradle_9.override { java = pkgs.jdk17; };
  android = pkgs.androidenv.composeAndroidPackages {
    # The app compiles against SDK 37; native modules also use AGP's default tools.
    platformVersions = [
      "36"
      "37.0"
    ];
    buildToolsVersions = [
      "36.0.0"
      "37.0.0"
    ];
    includeNDK = true;
    ndkVersions = [ "27.1.12297006" ];
    cmakeVersions = [ "3.22.1" ];
  };
  sdk = "${android.androidsdk}/libexec/android-sdk";
  nodeInputs = [
    pkgs.nodejs_22
    pnpmConfigHook10
  ];
  build =
    preview:
    pkgs.stdenvNoCC.mkDerivation (finalAttrs: {
      pname = if preview then "trip-weather-preview" else "trip-weather-android";
      version = (lib.importJSON ../apps/mobile/app.json).expo.version;
      inherit src pnpmDeps;
      nativeBuildInputs = nodeInputs ++ [
        gradle
        pkgs.jdk17
        pkgs.python3
      ];
      mitmCache = gradle.fetchDeps {
        pkg = finalAttrs.finalPackage;
        data = ./gradle-deps.json;
        # Match the Nix build sandbox's /bin/sh for pnpm and Ninja.
        bwrapFlags = "--ro-bind ${pkgs.bash}/bin /bin";
      };

      ANDROID_HOME = sdk;
      JAVA_HOME = pkgs.jdk17.home;
      CI = "true";
      EXPO_OFFLINE = "1";
      EXPO_NO_TELEMETRY = "1";
      preConfigure = ''
        export HOME=$(mktemp -d)
      '';
      preBuild = ''
        export NODE_ENV=production
        cd apps/mobile
        pnpm exec expo prebuild --platform android --no-install
        cd android
        # Expo's default release key is public. Only the separate preview app uses it.
        cat >> app/build.gradle <<'GRADLE'

        android.buildTypes.release {
            ${if preview then "applicationIdSuffix '.preview'" else "signingConfig = null"}
        }
        GRADLE
      '';
      gradleFlags = [
        "--max-workers=4"
        "-Pandroid.aapt2FromMavenOverride=${sdk}/build-tools/37.0.0/aapt2"
      ];
      gradleBuildTask = ":app:assembleRelease" + lib.optionalString (!preview) " :app:bundleRelease";
      # The Maven artifacts contain all ABIs. Compile only one when refreshing the lock.
      gradleUpdateTask = finalAttrs.gradleBuildTask + " -PreactNativeArchitectures=arm64-v8a";
      installPhase = ''
        mkdir -p $out
        cd app/build/outputs
      ''
      + (
        if preview then
          ''
            cp apk/release/app-release.apk $out/trip-weather-preview.apk
          ''
        else
          ''
            cp apk/release/app-release-unsigned.apk $out/trip-weather-unsigned.apk
            cp bundle/release/app-release.aab $out/trip-weather-unsigned.aab
          ''
      );
      dontFixup = true;
    });
in
{
  android = build false;
  android-preview = build true;
  mobile-check = pkgs.stdenvNoCC.mkDerivation {
    name = "trip-weather-mobile-check";
    inherit src pnpmDeps;
    nativeBuildInputs = nodeInputs;
    buildPhase = "pnpm --filter '@trip-weather/mobile...' typecheck";
    installPhase = "touch $out";
  };
}
