import cv2
import sys
import json
import numpy as np

def detect_faces(video_path):
    face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
    cap = cv2.VideoCapture(video_path)
    
    frame_count = 0
    # Store list of face centers for each frame: [[(x,y), (x,y)], [(x,y)], ...]
    all_frame_faces = []
    
    while cap.isOpened():
        ret, frame = cap.read()
        if not ret:
            break
            
        # Process every 15th frame to speed up
        if frame_count % 15 == 0:
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = face_cascade.detectMultiScale(gray, 1.1, 4)
            
            frame_faces = []
            for (x, y, w, h) in faces:
                frame_faces.append({
                    'x': int(x + w/2), # Center X
                    'y': int(y + h/2), # Center Y
                    'w': int(w),
                    'h': int(h)
                })
            # Sort by X position to consistently identify Left vs Right speaker
            frame_faces.sort(key=lambda f: f['x'])
            all_frame_faces.append(frame_faces)
        
        frame_count += 1
        
    cap.release()
    
    if not all_frame_faces:
        return json.dumps({"mode": "single", "found": False})

    # Analyze: Is this a single speaker or interview (split screen)?
    # Count how many frames had >= 2 faces
    multi_face_frames = sum(1 for f in all_frame_faces if len(f) >= 2)
    total_sampled = len(all_frame_faces)
    
    # If > 30% of frames have 2+ faces, treat as interview/split-screen
    is_interview = (multi_face_frames / total_sampled) > 0.3
    
    if is_interview:
        # Calculate average positions for Left (Speaker 1) and Right (Speaker 2)
        # We take the first 2 faces from frames that have at least 2
        left_faces = [f[0] for f in all_frame_faces if len(f) >= 2]
        right_faces = [f[1] for f in all_frame_faces if len(f) >= 2]
        
        avg_left_x = int(sum(f['x'] for f in left_faces) / len(left_faces))
        avg_right_x = int(sum(f['x'] for f in right_faces) / len(right_faces))
        
        return json.dumps({
            "mode": "split",
            "found": True,
            "speakers": [
                {"x": avg_left_x, "role": "left"},
                {"x": avg_right_x, "role": "right"}
            ]
        })
    else:
        # Single speaker logic
        # Flatten all faces
        all_faces = [face for frame in all_frame_faces for face in frame]
        if not all_faces:
             return json.dumps({"mode": "single", "found": False})
             
        avg_x = int(sum(f['x'] for f in all_faces) / len(all_faces))
        return json.dumps({
            "mode": "single",
            "found": True,
            "x": avg_x
        })

if __name__ == "__main__":
    video_path = sys.argv[1]
    print(detect_faces(video_path))
