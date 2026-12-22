#!/usr/bin/env bash

# DEPRECATION WARNING
echo "❌ ERROR: This script is deprecated, use 'pnpm protos:publish abacus' instead (see protoV2/README.md)" >&2
exit 1

cd ./proto/abacus
cd ./proto-ts || exit

v=$(npm view @injectivelabs/abacus-proto-ts version)
echo "current package version: $v"

v1="${v%.*}.$((${v##*.}+1))"
echo "new package version: $v1"

npm version $v1
npm publish
