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
          appSrc = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              ./package.json
              ./pnpm-workspace.yaml
              ./pnpm-lock.yaml
              ./packages/core
              ./apps/web
              ./apps/mobile/package.json
            ];
          };
          pnpmConfigHook10 = pkgs.pnpmConfigHook.overrideAttrs (prevAttrs: {
            propagatedBuildInputs = (prevAttrs.propagatedBuildInputs or [ ]) ++ [ pkgs.pnpm_10 ];
          });
          bundle = pkgs.stdenvNoCC.mkDerivation (finalAttrs: {
            pname = "route-weather";
            version = "0.2.0";
            src = appSrc;

            nativeBuildInputs = [
              pkgs.nodejs_22
              pnpmConfigHook10
            ];

            pnpmDeps = pkgs.fetchPnpmDeps {
              inherit (finalAttrs) pname version src;
              fetcherVersion = 3;
              pnpm = pkgs.pnpm_10;
              hash = "sha256-bOT/JpoWcYrhyaIwfSca0GpuxKA1ChXjPPtQNTfuzck=";
            };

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
          });
        in
        {
          inherit bundle;
          default = bundle;
        });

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
