#!/bin/bash

echo "🚀 Starting Consumable Tracker..."
echo ""

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo "❌ Docker is not installed. Please install Docker first."
    exit 1
fi

# Check if Docker Compose is installed
if ! command -v docker-compose &> /dev/null && ! docker compose version &> /dev/null; then
    echo "❌ Docker Compose is not installed. Please install Docker Compose first."
    exit 1
fi

# Determine which docker compose command to use
if docker compose version &> /dev/null; then
    DOCKER_COMPOSE="docker compose"
else
    DOCKER_COMPOSE="docker-compose"
fi

echo "📦 Building and starting containers..."
$DOCKER_COMPOSE up -d --build

echo ""
echo "⏳ Waiting for services to be ready..."
sleep 10

# Check if services are running
if $DOCKER_COMPOSE ps | grep -q "Up"; then
    echo ""
    echo "✅ Consumable Tracker is running!"
    echo ""
    echo "📱 Access the app:"
    echo "   Web Interface: http://localhost:3000"
    echo "   API Endpoint:  http://localhost:5000/api"
    echo ""
    echo "📋 Useful commands:"
    echo "   View logs:     $DOCKER_COMPOSE logs -f"
    echo "   Stop app:      $DOCKER_COMPOSE down"
    echo "   Restart:       $DOCKER_COMPOSE restart"
    echo ""
else
    echo ""
    echo "⚠️  Some services may not be running. Check logs with:"
    echo "   $DOCKER_COMPOSE logs"
fi
