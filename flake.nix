{
  description = "Trip Weather monorepo (static web SPA + Expo React Native app)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      packages = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          lib = pkgs.lib;
          manifests = lib.fileset.unions [
            ./package.json
            ./pnpm-workspace.yaml
            ./pnpm-lock.yaml
            ./packages/core/package.json
            ./apps/web/package.json
            ./apps/mobile/package.json
          ];
          appSrc = app: lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [ manifests ./packages/core app ];
          };
          pnpmDeps = pkgs.fetchPnpmDeps {
            pname = "route-weather";
            src = lib.fileset.toSource { root = ./.; fileset = manifests; };
            fetcherVersion = 3;
            pnpm = pkgs.pnpm_10;
            hash = "sha256-bOT/JpoWcYrhyaIwfSca0GpuxKA1ChXjPPtQNTfuzck=";
          };
          pnpmConfigHook10 = pkgs.pnpmConfigHook.overrideAttrs (prevAttrs: {
            propagatedBuildInputs = (prevAttrs.propagatedBuildInputs or [ ]) ++ [ pkgs.pnpm_10 ];
          });
          bundle = pkgs.stdenvNoCC.mkDerivation {
            pname = "route-weather";
            version = "0.2.0";
            src = appSrc ./apps/web;
            inherit pnpmDeps;

            nativeBuildInputs = [
              pkgs.nodejs_22
              pnpmConfigHook10
            ];

            buildPhase = ''
              runHook preBuild
              pnpm --filter @trip-weather/web build
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              cp -r apps/web/dist $out
              runHook postInstall
            '';
          };
        in
        {
          inherit bundle;
          default = bundle;
        } // lib.optionalAttrs (system == "x86_64-linux") (import ./nix/android.nix {
          pkgs = import nixpkgs {
            inherit system;
            config.android_sdk.accept_license = true;
            config.allowUnfree = true;
          };
          inherit pnpmConfigHook10 pnpmDeps;
          src = appSrc ./apps/mobile;
        }));

      apps.x86_64-linux.update-android-deps =
        let
          pkgs = nixpkgs.legacyPackages.x86_64-linux;
          update = self.packages.x86_64-linux.android.mitmCache.updateScript;
        in {
          type = "app";
          program = "${pkgs.writeShellScript "update-android-deps" ''
            set -eu
            ${update}
            # Android lint also queries two mutable indexes, not build dependencies.
            lock=nix/gradle-deps.json
            ${pkgs.jq}/bin/jq --indent 1 'del(
              ."https://dl.google.com"."play-sdk/index/snapshot",
              ."https://maven.google.com"."master-index"
            )' "$lock" > "$lock.tmp"
            mv "$lock.tmp" "$lock"
          ''}";
        };

      devShells = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
        in
        {
          default = pkgs.mkShell {
            packages = with pkgs; [
              nodejs_22
              pnpm
              pkg-config
              python3
            ];

            shellHook = ''
              export PNPM_HOME="$PWD/.pnpm-home"
              export PATH="$PNPM_HOME:$PATH"
            '';
          };
        });
    };
}
