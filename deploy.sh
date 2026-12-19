#!/bin/bash
# This script builds the frontend and deploys to Firebase.

echo "Building the frontend app first..."
./build.sh

echo "Deploying to the default Firebase project..."
firebase deploy --only functions,hosting "$@"
