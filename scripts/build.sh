#!/bin/bash

# source .env if it exists
# `set -a` is scoped tightly around the `.env` load: it exists so that the keys
# defined there are exported to `next build`, and nothing more. Leaving
# allexport on for the rest of the script would also export every local
# variable declared below -- including the untrusted commit message -- into the
# environment of every child process it spawns.
set -a
[ -f .env ] && . .env
set +a

# find the last commit hash and commit comment and author
COMMIT_AUTHOR=$(git log -1 --pretty=%an)
COMMIT_HASH=$(git rev-parse HEAD)
COMMIT_COMMENT=$(git log -1 --pretty=%B)
# starting time in UTC string and timestamp (for calculating build duration)
START_TIME=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
START_TIME_TS=$(date -u +"%s")

echo ""
echo "======================="
echo "🔨 New build started"
echo "💬 $COMMIT_COMMENT"
echo "🦙 $COMMIT_AUTHOR"
echo "📸 $COMMIT_HASH"
echo "======================="
echo ""

# Generate list.js file based on chainid-*.js files in additionalChainRegistry
echo "📝 Generating list.js from additionalChainRegistry files..."
CHAIN_REGISTRY_DIR="constants/additionalChainRegistry"
LIST_FILE="$CHAIN_REGISTRY_DIR/list.js"

# Generate the list.js content
echo "// Auto-generated file - do not edit manually" > "$LIST_FILE"
echo "" >> "$LIST_FILE"

# Generate imports
IMPORT_COUNT=0
IMPORT_VARS=""
INVALID_FILES=""
# The file list is consumed line by line with `read` instead of the previous
# unquoted `for file in $CHAIN_FILES`, which word-split the list on IFS and so
# silently mangled any path containing whitespace. Process substitution keeps
# the loop body in the current shell, so IMPORT_COUNT and IMPORT_VARS survive it.
while IFS= read -r file; do
    [ -n "$file" ] || continue
    # Extract filename without extension and path
    filename=$(basename "$file" .js)
    # Extract chain ID from filename (chainid-XXXXX.js -> XXXXX)
    chain_id=${filename#chainid-}

    # This filename is contributor-controlled and is about to be interpolated
    # verbatim into a generated JavaScript source file. A name such as
    # `chainid-1";import x from"./evil.js` would terminate the import statement
    # and append attacker-chosen code to list.js, which is then bundled into the
    # deployed site. Only a plain decimal chain ID can be safely emitted, so
    # anything else is rejected and fails the build rather than being written out.
    case "$chain_id" in
        ''|*[!0-9]*)
            echo "  ✗ Rejected $file: chain ID must be a non-empty decimal number"
            INVALID_FILES="$INVALID_FILES $file"
            continue
            ;;
    esac

    # Generate import statement with descriptive variable name
    import_var="chain_${chain_id}"
    echo "import {data as $import_var} from \"./$filename.js\"" >> "$LIST_FILE"
    IMPORT_VARS="$IMPORT_VARS $import_var"
    IMPORT_COUNT=$((IMPORT_COUNT + 1))
done < <(find "$CHAIN_REGISTRY_DIR" -name "chainid-*.js" | LC_ALL=C sort)

# Fail loudly on a rejected filename. Emitting a partial list.js and continuing
# would ship a chain registry that is silently missing entries.
if [ -n "$INVALID_FILES" ]; then
  echo ""
  echo "🚨 Invalid chain registry filename(s):$INVALID_FILES"
  echo "   Expected $CHAIN_REGISTRY_DIR/chainid-<decimal>.js"
  exit 1
fi

# An empty result means the directory moved or `find` failed. Without this guard
# the build would happily produce an empty overwrittenChains array.
if [ "$IMPORT_COUNT" -eq 0 ]; then
  echo ""
  echo "🚨 No chainid-*.js files found in $CHAIN_REGISTRY_DIR"
  exit 1
fi

echo "" >> "$LIST_FILE"
echo "" >> "$LIST_FILE"

# Generate export statement
echo "export const overwrittenChains = [" >> "$LIST_FILE"
# Convert space-separated list to comma-separated with proper formatting
formatted_vars=$(echo "$IMPORT_VARS" | sed 's/^ *//;s/ *$//;s/ /,\n    /g')
echo "    $formatted_vars" >> "$LIST_FILE"
echo "]" >> "$LIST_FILE"

echo "✅ Generated $LIST_FILE with $IMPORT_COUNT chain imports"

if [ -n "${ONLY_LIST_FILE:-}" ]; then
  echo "ONLY_LIST_FILE is set, exiting after generating list.js"
  exit 0
fi

# Run duplicate key checks
echo ""
echo "🔍 Running duplicate key checks..."
node tests/check-duplicate-keys.js
DUPLICATE_CHECK_STATUS=$?

if [ $DUPLICATE_CHECK_STATUS -ne 0 ]; then
  echo ""
  echo "🚨 Duplicate key check failed! Fix duplicates before building."
  exit 1
fi

next build 2>&1 | tee build.log
BUILD_STATUS=${PIPESTATUS[0]}

BUILD_TIME_SEC=$(($(date -u +"%s") - $START_TIME_TS))
BUILD_TIME_MIN=$(($BUILD_TIME_SEC / 60))
BUILD_TIME_STR=$(printf "%ss" $(($BUILD_TIME_SEC % 60)))
if [ $BUILD_TIME_MIN -gt 0 ]; then
  BUILD_TIME_STR=$(printf "%sm %s" $BUILD_TIME_MIN $BUILD_TIME_STR)
fi

# find the parent directory name of the file _buildManifest.js within the .next/static directory
# `head -n 1` keeps this a single value: a stale .next directory can contain more
# than one _buildManifest.js, which previously produced a multi-line BUILD_ID
# that was printed and forwarded to build-msg.js as one malformed argument.
BUILD_ID=$(find .next -name _buildManifest.js | sed 's/\/_buildManifest.js//g' | sed 's/\.next\/static\///g' | head -n 1)

# Only run post-export if the build succeeded
if [ $BUILD_STATUS -eq 0 ]; then
  ./scripts/post-export.sh
  POST_EXPORT_STATUS=$?

  # If post-export failed, always exit with 1
  if [ $POST_EXPORT_STATUS -ne 0 ]; then
    echo ""
    echo "⚠️  Post-export script failed with status $POST_EXPORT_STATUS"
    BUILD_STATUS=1
  fi
else
  echo ""
  echo "⚠️  Build failed, skipping post-export script"
fi

echo ""
echo "======================="
if [ $BUILD_STATUS -eq 0 ]; then
  echo "🎉 Build succeeded in $BUILD_TIME_STR"
else
  echo "🚨 Build failed in $BUILD_TIME_STR"
fi
echo "📅 Build started at: $START_TIME"
if [ -n "$BUILD_ID" ]; then
  echo "📦 Build ID: $BUILD_ID"
fi
echo "======================="
echo "💬 [$COMMIT_COMMENT]"
echo "🦙 $COMMIT_AUTHOR"
echo "📸 $COMMIT_HASH"
echo "======================="
echo ""

node ./scripts/build-msg.js "$BUILD_STATUS" "$BUILD_TIME_STR" "$START_TIME" "$BUILD_ID" "$COMMIT_COMMENT" "$COMMIT_AUTHOR" "$COMMIT_HASH"

# exit with the build status
exit $BUILD_STATUS