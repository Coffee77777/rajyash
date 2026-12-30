<?php
// ── Rajyash — Trips API ──────────────────────────────────────────
// trips.driver_id = users.id (the driver's user record)
//
// GET  /trips.php              → driver: own active trips
// GET  /trips.php?id=X         → single trip detail
// PUT  /trips.php?id=X         → driver: advance trip status

require __DIR__ . '/config.php';
cors();
$pdo    = getDB();
$method = $_SERVER['REQUEST_METHOD'];
$me     = requireAuth();

// ── GET ──────────────────────────────────────────────────────────
if ($method === 'GET') {
    $id = isset($_GET['id']) ? (int)$_GET['id'] : 0;

    if ($id) {
        $stmt = $pdo->prepare("
            SELECT t.*,
                   r.food_type, r.approx_kg, r.ready_by, r.pickup_address, r.status AS req_status,
                   don.name AS donor_name, don.phone AS donor_phone, don.address AS donor_address,
                   u.name AS driver_name
            FROM trips t
            JOIN requests r  ON r.id  = t.request_id
            JOIN donors   don ON don.id = r.donor_id
            JOIN users    u   ON u.id  = t.driver_id
            WHERE t.id = ?
            LIMIT 1
        ");
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) jsonOut(['error' => 'Not found'], 404);

        // Access: admin or the assigned driver
        if ($me['role'] !== 'admin' && (int)$row['driver_id'] !== (int)$me['sub']) {
            jsonOut(['error' => 'Access denied'], 403);
        }
        jsonOut($row);
    }

    // List
    if ($me['role'] === 'admin') {
        $stmt = $pdo->prepare("
            SELECT t.id, t.status, t.created_at,
                   r.food_type, r.pickup_address,
                   don.name AS donor_name,
                   u.name  AS driver_name
            FROM trips t
            JOIN requests r   ON r.id   = t.request_id
            JOIN donors   don ON don.id = r.donor_id
            JOIN users    u   ON u.id   = t.driver_id
            ORDER BY t.created_at DESC
            LIMIT 200
        ");
        $stmt->execute();
    } else {
        // Driver: list their own active trips (driver_id = me.sub)
        $stmt = $pdo->prepare("
            SELECT t.id, t.status, t.created_at, t.sub_driver_name, t.sub_driver_phone,
                   t.pickup_photo, t.delivery_photo,
                   r.id AS request_id, r.food_type, r.food_items, r.food_count,
                   r.approx_kg, r.pickup_address, r.pickup_lat, r.pickup_lng, r.ready_by,
                   don.name AS donor_name, don.phone AS donor_phone, don.address AS donor_address
            FROM trips t
            JOIN requests r   ON r.id   = t.request_id
            JOIN donors   don ON don.id = r.donor_id
            WHERE t.driver_id = ?
            ORDER BY t.created_at DESC
            LIMIT 50
        ");
        $stmt->execute([$me['sub']]);
        // Note: returns ALL trips for the driver (active + delivered) so portal can show completed section
    }

    jsonOut($stmt->fetchAll());
}

// ── Shared status-advance logic (used by both PUT and POST) ───────
function advanceTripStatus(PDO $pdo, array $me, int $id, string $status, ?string $pickupPhotoPath, ?string $deliveryPhotoPath = null): void {
    $driverAllowed = ['ride_started', 'picked_up', 'delivered'];
    $adminAllowed  = ['assigned', 'accepted', 'ride_started', 'picked_up', 'delivered', 'cancelled'];

    $allowed = $me['role'] === 'admin' ? $adminAllowed : $driverAllowed;
    if (!in_array($status, $allowed, true)) jsonOut(['error' => 'Invalid status'], 400);

    $tq = $pdo->prepare("SELECT * FROM trips WHERE id = ? LIMIT 1");
    $tq->execute([$id]);
    $trip = $tq->fetch();
    if (!$trip) jsonOut(['error' => 'Trip not found'], 404);

    if ($me['role'] !== 'admin' && (int)$trip['driver_id'] !== (int)$me['sub']) {
        jsonOut(['error' => 'Access denied'], 403);
    }

    if ($pickupPhotoPath) {
        $pdo->prepare("UPDATE trips SET status = ?, pickup_photo = ? WHERE id = ?")
            ->execute([$status, $pickupPhotoPath, $id]);
    } elseif ($deliveryPhotoPath) {
        $pdo->prepare("UPDATE trips SET status = ?, delivery_photo = ? WHERE id = ?")
            ->execute([$status, $deliveryPhotoPath, $id]);
    } else {
        $pdo->prepare("UPDATE trips SET status = ? WHERE id = ?")->execute([$status, $id]);
    }

    $reqStatus = match($status) {
        'ride_started' => 'ride_started',
        'picked_up'    => 'picked_up',
        'delivered'    => 'delivered',
        'cancelled'    => 'cancelled',
        default        => null,
    };
    if ($reqStatus) {
        $pdo->prepare("UPDATE requests SET status = ? WHERE id = ?")
            ->execute([$reqStatus, $trip['request_id']]);
    }

    auditLog($pdo, $me['sub'], 'trip_status', 'trips', $id,
        ['from' => $trip['status'], 'to' => $status]);

    jsonOut(['success' => true]);
}

// ── POST — photo upload (PHP only populates $_FILES on POST) ────────
if ($method === 'POST') {
    $id     = isset($_GET['id']) ? (int)$_GET['id'] : 0;
    $status = $_POST['status'] ?? $_GET['status'] ?? '';
    if (!$id || !$status) jsonOut(['error' => 'id and status required'], 400);

    $uploadDir = __DIR__ . '/uploads/';
    if (!is_dir($uploadDir)) mkdir($uploadDir, 0755, true);

    // Save a single file upload; returns 'uploads/filename' or null
    function saveUpload(string $key, string $prefix, string $uploadDir): ?string {
        $f = $_FILES[$key] ?? null;
        if (!$f) return null;
        // Normalise: PHP may give single-file or first element of array upload
        $tmpName = is_array($f['tmp_name']) ? $f['tmp_name'][0] : $f['tmp_name'];
        $error   = is_array($f['error'])    ? $f['error'][0]    : $f['error'];
        $name    = is_array($f['name'])     ? $f['name'][0]     : $f['name'];
        if (empty($tmpName) || $error !== UPLOAD_ERR_OK) return null;
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!in_array($ext, ['jpg','jpeg','png','webp'])) return null;
        $filename = $prefix . uniqid('', true) . '.' . $ext;
        return move_uploaded_file($tmpName, $uploadDir . $filename) ? 'uploads/' . $filename : null;
    }

    // Save multiple delivery photos (sent as delivery_photo[]) — returns comma-separated paths
    function saveDeliveryPhotos(string $prefix, string $uploadDir): ?string {
        // Frontend appends as 'delivery_photo[]'; PHP normalises to $_FILES['delivery_photo'] with array values
        $f = $_FILES['delivery_photo'] ?? null;
        if (!$f) return null;
        $tmpNames = is_array($f['tmp_name']) ? $f['tmp_name'] : [$f['tmp_name']];
        $errors   = is_array($f['error'])    ? $f['error']    : [$f['error']];
        $names    = is_array($f['name'])     ? $f['name']     : [$f['name']];
        $paths = [];
        foreach ($tmpNames as $i => $tmpName) {
            if (empty($tmpName) || $errors[$i] !== UPLOAD_ERR_OK) continue;
            $ext = strtolower(pathinfo($names[$i], PATHINFO_EXTENSION));
            if (!in_array($ext, ['jpg','jpeg','png','webp'])) continue;
            $filename = $prefix . uniqid('', true) . '.' . $ext;
            if (move_uploaded_file($tmpName, $uploadDir . $filename)) {
                $paths[] = 'uploads/' . $filename;
            }
        }
        return $paths ? implode(',', $paths) : null;
    }

    $pickupPhotoPath   = saveUpload('pickup_photo', 'pickup_', $uploadDir);
    $deliveryPhotoPath = saveDeliveryPhotos('delivery_', $uploadDir);

    advanceTripStatus($pdo, $me, $id, $status, $pickupPhotoPath, $deliveryPhotoPath);
}

// ── PUT — advance trip status without photo (JSON body) ───────────
if ($method === 'PUT') {
    $id = isset($_GET['id']) ? (int)$_GET['id'] : 0;
    if (!$id) jsonOut(['error' => 'id required'], 400);

    $body   = json_decode(file_get_contents('php://input'), true) ?? [];
    $status = $body['status'] ?? $_GET['status'] ?? '';

    advanceTripStatus($pdo, $me, $id, $status, null);
}

jsonOut(['error' => 'Method not allowed'], 405);
