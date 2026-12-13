"""Local planar track: Shi-Tomasi + forward/backward pyramidal LK + RANSAC.

Independent implementation using OpenCV APIs; accepts a normalized rectangle.
Returns normalized reference-to-current homographies, with quality measurements.
"""
import argparse
import json
import sys
import cv2
import numpy as np


def track_video(source, roi, max_frames=7200):
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        raise ValueError('Video could not be opened')
    fps = cap.get(cv2.CAP_PROP_FPS)
    width, height = int(cap.get(3)), int(cap.get(4))
    if not (0 < fps <= 240) or min(width, height) < 16:
        raise ValueError('Invalid video metadata')
    scale = min(1.0, 1280 / width)
    w, h = round(width * scale), round(height * scale)
    ok, frame = cap.read()
    if not ok:
        raise ValueError('Empty video')
    gray = cv2.cvtColor(cv2.resize(frame, (w, h)), cv2.COLOR_BGR2GRAY)
    x, y, rw, rh = roi
    if not (0 <= x < 1 and 0 <= y < 1 and rw > 0 and rh > 0 and x + rw <= 1 and y + rh <= 1):
        raise ValueError('ROI must fit inside normalized video bounds')
    mask = np.zeros_like(gray)
    mask[round(y*h):round((y+rh)*h), round(x*w):round((x+rw)*w)] = 255
    points = cv2.goodFeaturesToTrack(gray, maxCorners=600, qualityLevel=.008, minDistance=5, mask=mask, blockSize=5)
    if points is None or len(points) < 16:
        raise ValueError('Not enough texture in selected rectangle')
    reference = points.copy()
    transform = np.diag([w, h, 1.0])
    inv = np.linalg.inv(transform)
    matrices = [np.eye(3).ravel().tolist()]
    diagnostics = []
    params = dict(winSize=(21, 21), maxLevel=4, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, .01))
    while len(matrices) < max_frames:
        ok, frame = cap.read()
        if not ok:
            break
        current = cv2.cvtColor(cv2.resize(frame, (w, h)), cv2.COLOR_BGR2GRAY)
        forward, good, _ = cv2.calcOpticalFlowPyrLK(gray, current, points, None, **params)
        if forward is None:
            raise ValueError(f'Track lost at frame {len(matrices)}')
        backward, reverse, _ = cv2.calcOpticalFlowPyrLK(current, gray, forward, None, **params)
        valid = (good.ravel() == 1) & (reverse.ravel() == 1) & (np.linalg.norm(backward - points, axis=2).ravel() < .7)
        reference, forward = reference[valid], forward[valid]
        if len(reference) < 12:
            raise ValueError(f'Track confidence lost at frame {len(matrices)}; choose another region')
        matrix, inliers = cv2.findHomography(reference, forward, cv2.RANSAC, 1.3, maxIters=3000, confidence=.999)
        if matrix is None or int(inliers.sum()) < 10:
            raise ValueError(f'No stable plane at frame {len(matrices)}')
        projected = cv2.perspectiveTransform(reference, matrix)
        residual = np.linalg.norm(projected - forward, axis=2).ravel()[inliers.ravel() == 1]
        median = float(np.median(residual))
        if median > 1.2:
            raise ValueError(f'Excessive planar error at frame {len(matrices)}')
        normalized = inv @ matrix @ transform
        normalized /= normalized[2, 2]
        matrices.append(normalized.ravel().tolist())
        diagnostics.append(dict(frame=len(matrices)-1, points=len(reference), inliers=int(inliers.sum()), medianErrorPixels=median))
        points, gray = forward, current
    cap.release()
    return dict(fps=fps, frames=matrices, sourceWidth=width, sourceHeight=height, analysisWidth=w,
                roi=roi, method='Shi-Tomasi / forward-backward LK / RANSAC homography', diagnostics=diagnostics)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source')
    parser.add_argument('--roi', default='[0.25,0.2,0.5,0.6]')
    parser.add_argument('--output')
    args = parser.parse_args()
    try:
        result = track_video(args.source, json.loads(args.roi))
        serialized = json.dumps(result, separators=(',', ':'))
        if args.output:
            with open(args.output, 'w', encoding='utf-8') as handle:
                handle.write(serialized)
            print(json.dumps(dict(ok=True, frames=len(result['frames']), fps=result['fps'], maxMedianError=max(x['medianErrorPixels'] for x in result['diagnostics']))))
        else:
            print(serialized)
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
