"""Decode QR PNGs with OpenCV and print one JSON result per file. Used by the tests.

Tries OpenCV's classic detector, then its ArUco-based one. Phone cameras (Apple Vision,
Google ML Kit) are more forgiving than either, so passing here is a conservative check."""
import json
import sys

import cv2

classic = cv2.QRCodeDetector()
aruco = cv2.QRCodeDetectorAruco()
out = []
for path in sys.argv[1:]:
    img = cv2.imread(path)
    text = classic.detectAndDecode(img)[0] or aruco.detectAndDecode(img)[0]
    out.append(text)
print(json.dumps(out))
