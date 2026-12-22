#!/usr/bin/env bash

# DEPRECATION WARNING
echo "❌ ERROR: This script is deprecated, use 'pnpm protos:publish mito' instead (see protoV2/README.md)" >&2
exit 1

cd ./proto/mito
cd ./proto-ts || exit

v=$(npm view @injectivelabs/mito-proto-ts version)
echo "current package version: $v"

v1="${v%.*}.$((${v##*.}+1))"
echo "new package version: $v1"

npm version $v1
npm publish
