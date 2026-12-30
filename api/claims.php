<?php
// ── Rajyash — Captain Claims API ────────────────────────────────
// GET  /claims.php          → list pending/claimed claims for the current captain
// POST /claims.php          → claim a request (body: {request_id: N}) — atomic, marks others void
// PUT  /claims.php?id=X     → update sub_driver info on a claimed trip (body: {sub_driver_name, sub_driver_phone})

require __DIR__ . '/config.php';
cors();
$pdo    = getDB();
$method = $_SERVER['REQUEST_METHOD'];

// Helper: verify caller is a captain (driver role + is_captain=1)
function requireCaptain($pdo) {
    $me = requireAuth();
    // Must be driver role
    if (($me['role'] ?? '') !== 'driver') jsonOut(['error' => 'Driver access only'], 403);
    // Must be captain
    $chk = $pdo->prepare("SELECT is_captain FROM drivers WHERE user_id = ? LIMIT 1");
    $chk->execute([$me['sub']]);
    $row = $chk->fetch();
    if (!$row || !$row['is_captain']) jsonOut(['error' => 'Captain access only'], 403);
    return $me;
}

if ($method === 'GET') {
    $me = requireCaptain($pdo);
    $driverId = $me['sub'];

    // Return all pending/claimed claims for this captain, with full request details
    $stmt = $pdo->prepare("
        SELECT rc.id as claim_id, rc.status as claim_status, rc.claimed_at,
               r.id as request_id, r.food_type, r.food_items, r.food_count, r.approx_kg, r.pickup_address,
               r.pickup_lat, r.pickup_lng, r.ready_by, r.status as request_status, r.created_at,
               dn.name as donor_name, dn.phone as donor_phone,
               t.id as trip_id, t.sub_driver_name, t.sub_driver_phone, t.status as trip_status
        FROM request_claims rc
        JOIN requests r ON r.id = rc.request_id
        LEFT JOIN users dn ON dn.id = r.donor_id
        LEFT JOIN trips t ON t.request_id = r.id AND t.driver_id = ?
        WHERE rc.driver_id = ? AND rc.status IN ('pending','claimed')
        ORDER BY rc.created_at DESC
        LIMIT 50
    ");
    $stmt->execute([$driverId, $driverId]);
    jsonOut($stmt->fetchAll());
}

if ($method === 'POST') {
    $me = requireCaptain($pdo);
    $driverId = $me['sub'];
    $body = json_decode(file_get_contents('php://input'), true) ?? [];
    $requestId = isset($body['request_id']) ? (int)$body['request_id'] : 0;
    if (!$requestId) jsonOut(['error' => 'request_id required'], 400);

    // Verify this captain has a pending claim for this request
    $chk = $pdo->prepare("SELECT id FROM request_claims WHERE request_id=? AND driver_id=? AND status='pending' LIMIT 1");
    $chk->execute([$requestId, $driverId]);
    if (!$chk->fetch()) jsonOut(['error' => 'No pending claim found'], 404);

    // Check request is still claimable (not already claimed by another captain)
    $reqChk = $pdo->prepare("SELECT status FROM requests WHERE id=? LIMIT 1");
    $reqChk->execute([$requestId]);
    $req = $reqChk->fetch();
    if (!$req) jsonOut(['error' => 'Request not found'], 404);
    if (!in_array($req['status'], ['requested','under_review'])) jsonOut(['error' => 'Request already claimed or closed'], 409);

    // Atomic claim: mark this captain's claim as 'claimed', all others as 'void'
    $pdo->beginTransaction();
    try {
        $pdo->prepare("UPDATE request_claims SET status='void' WHERE request_id=? AND driver_id != ? AND status='pending'")
            ->execute([$requestId, $driverId]);
        $pdo->prepare("UPDATE request_claims SET status='claimed', claimed_at=NOW() WHERE request_id=? AND driver_id=?")
            ->execute([$requestId, $driverId]);
        // Create trip with status 'assigned'
        $pdo->prepare("INSERT INTO trips (request_id, driver_id, status) VALUES (?,?,'assigned')")
            ->execute([$requestId, $driverId]);
        $tripId = (int)$pdo->lastInsertId();
        // Update request status to 'assigned'
        $pdo->prepare("UPDATE requests SET status='assigned' WHERE id=?")->execute([$requestId]);
        $pdo->commit();
        auditLog($pdo, $driverId, 'claim_request', 'requests', $requestId, ['trip_id' => $tripId]);
        jsonOut(['success' => true, 'trip_id' => $tripId]);
    } catch (Exception $e) {
        $pdo->rollBack();
        jsonOut(['error' => 'Claim failed: ' . $e->getMessage()], 500);
    }
}

if ($method === 'PUT') {
    $me = requireCaptain($pdo);
    $driverId = $me['sub'];
    $tripId = isset($_GET['id']) ? (int)$_GET['id'] : 0;
    if (!$tripId) jsonOut(['error' => 'id required'], 400);

    // Verify trip belongs to this captain
    $chk = $pdo->prepare("SELECT id FROM trips WHERE id=? AND driver_id=? LIMIT 1");
    $chk->execute([$tripId, $driverId]);
    if (!$chk->fetch()) jsonOut(['error' => 'Trip not found'], 404);

    $body = json_decode(file_get_contents('php://input'), true) ?? [];
    $subName  = trim($body['sub_driver_name']  ?? '');
    $subPhone = trim($body['sub_driver_phone'] ?? '');

    $pdo->prepare("UPDATE trips SET sub_driver_name=?, sub_driver_phone=? WHERE id=?")
        ->execute([$subName ?: null, $subPhone ?: null, $tripId]);

    auditLog($pdo, $driverId, 'set_sub_driver', 'trips', $tripId, ['name'=>$subName,'phone'=>$subPhone]);
    jsonOut(['success' => true]);
}

jsonOut(['error' => 'Method not allowed'], 405);
