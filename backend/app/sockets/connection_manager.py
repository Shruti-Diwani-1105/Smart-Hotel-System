import json
import logging
from typing import Dict, List, Set, Any
from fastapi import WebSocket

logger = logging.getLogger("websockets")

class WebSocketConnectionManager:
    def __init__(self):
        # Store active connections: channel_name -> Set[WebSocket]
        self.active_connections: Dict[str, Set[WebSocket]] = {
            "all": set(),
            "orders": set(),
            "kitchen": set(),
            "tables": set(),
            "rooms": set(),
            "billing": set(),
        }
        # Connection metadata: WebSocket -> dict
        self.connection_meta: Dict[WebSocket, Dict[str, Any]] = {}

    async def connect(self, websocket: WebSocket, channels: List[str] = None, user_info: Dict[str, Any] = None):
        await websocket.accept()
        self.active_connections["all"].add(websocket)
        self.connection_meta[websocket] = user_info or {}
        
        target_channels = channels or ["orders", "kitchen", "tables", "rooms", "billing"]
        for ch in target_channels:
            if ch in self.active_connections:
                self.active_connections[ch].add(websocket)
        
        logger.info(f"WebSocket client connected. Total clients: {len(self.active_connections['all'])}")

    def disconnect(self, websocket: WebSocket):
        for ch, conns in self.active_connections.items():
            if websocket in conns:
                conns.remove(websocket)
        if websocket in self.connection_meta:
            del self.connection_meta[websocket]
        logger.info(f"WebSocket client disconnected. Total clients: {len(self.active_connections['all'])}")

    async def broadcast(self, event_name: str, data: Any, channel: str = "all", sender_socket: WebSocket = None):
        payload = {
            "event": event_name,
            "channel": channel,
            "data": data,
        }
        message = json.dumps(payload, default=str)
        target_sockets = self.active_connections.get(channel, self.active_connections["all"])
        
        disconnected_sockets = []
        for socket in target_sockets:
            if socket == sender_socket:
                continue
            try:
                await socket.send_text(message)
            except Exception as e:
                logger.warning(f"Error sending message to websocket: {e}")
                disconnected_sockets.append(socket)
        
        for dead_socket in disconnected_sockets:
            self.disconnect(dead_socket)

manager = WebSocketConnectionManager()
