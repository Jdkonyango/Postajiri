<?php
require __DIR__ . '/common.php';

try {
    $pdo = getDatabase();
    $method = $_SERVER['REQUEST_METHOD'];

    if ($method === 'GET') {
        $rows = $pdo->query(
            'SELECT p.id AS project_id, p.name AS project_name, p.currency, p.vat_rate, p.tax_inclusive,
                    b.id AS branch_id, b.name AS branch_name, b.station_code, b.settings_json
             FROM projects p JOIN branches b ON b.project_id = p.id
             ORDER BY p.name, b.name'
        )->fetchAll();
        $projects = [];
        foreach ($rows as $row) {
            $projectId = $row['project_id'];
            if (!isset($projects[$projectId])) {
                $projects[$projectId] = [
                    'id' => $projectId,
                    'name' => $row['project_name'],
                    'currency' => $row['currency'],
                    'vat_rate' => (float) $row['vat_rate'],
                    'tax_inclusive' => (bool) $row['tax_inclusive'],
                    'branches' => [],
                ];
            }
            $settings = json_decode($row['settings_json'], true);
            $projects[$projectId]['branches'][] = [
                'id' => $row['branch_id'],
                'name' => $row['branch_name'],
                'station_code' => $row['station_code'],
                'settings' => is_array($settings) ? $settings : [],
            ];
        }
        jsonResponse(['projects' => array_values($projects)]);
    }

    if ($method === 'POST') {
        $body = json_decode(file_get_contents('php://input'), true);
        if (!is_array($body)) {
            jsonResponse(['message' => 'Invalid JSON body'], 400);
        }

        $type = (string) ($body['type'] ?? '');
        $name = trim((string) ($body['name'] ?? ''));
        $sellingMode = (string) ($body['selling_mode'] ?? 'retail');
        $allowedSellingModes = ['retail', 'pharmacy', 'restaurant', 'weight', 'service', 'custom'];
        if ($name === '') {
            jsonResponse(['message' => 'A project or branch name is required'], 422);
        }
        if (!in_array($sellingMode, $allowedSellingModes, true)) {
            jsonResponse(['message' => 'Select a supported selling mode'], 422);
        }
        $branchSettings = json_encode(['posSettings' => ['sellingMode' => $sellingMode]], JSON_THROW_ON_ERROR);

        if ($type === 'project') {
            $projectId = 'project-' . bin2hex(random_bytes(8));
            $branchId = 'branch-' . bin2hex(random_bytes(8));
            $branchName = trim((string) ($body['branch_name'] ?? 'Main Branch')) ?: 'Main Branch';
            $stationCode = trim((string) ($body['station_code'] ?? 'POS-01')) ?: 'POS-01';
            $pdo->beginTransaction();
            $project = $pdo->prepare(
                'INSERT INTO projects (id, name, currency, vat_rate, tax_inclusive, created_at)
                 VALUES (:id, :name, \'KSh\', 16, 0, CURRENT_TIMESTAMP)'
            );
            $project->execute([':id' => $projectId, ':name' => $name]);
            $branch = $pdo->prepare(
                'INSERT INTO branches (id, project_id, name, station_code, settings_json, created_at)
                 VALUES (:id, :project_id, :name, :station_code, :settings, CURRENT_TIMESTAMP)'
            );
            $branch->execute([
                ':id' => $branchId,
                ':project_id' => $projectId,
                ':name' => $branchName,
                ':station_code' => $stationCode,
                ':settings' => $branchSettings,
            ]);
            $pdo->commit();
            jsonResponse(['status' => 'created', 'project_id' => $projectId, 'branch_id' => $branchId], 201);
        }

        if ($type === 'branch') {
            $projectId = trim((string) ($body['project_id'] ?? ''));
            if ($projectId === '') {
                jsonResponse(['message' => 'A project is required for a branch'], 422);
            }
            $branchId = 'branch-' . bin2hex(random_bytes(8));
            $stationCode = trim((string) ($body['station_code'] ?? '')) ?: 'POS-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
            $branch = $pdo->prepare(
                'INSERT INTO branches (id, project_id, name, station_code, settings_json, created_at)
                 VALUES (:id, :project_id, :name, :station_code, :settings, CURRENT_TIMESTAMP)'
            );
            $branch->execute([
                ':id' => $branchId,
                ':project_id' => $projectId,
                ':name' => $name,
                ':station_code' => $stationCode,
                ':settings' => $branchSettings,
            ]);
            jsonResponse(['status' => 'created', 'project_id' => $projectId, 'branch_id' => $branchId], 201);
        }

        jsonResponse(['message' => 'Workspace type must be project or branch'], 422);
    }

    if ($method === 'PUT') {
        $context = requireBranchContext($pdo);
        $body = json_decode(file_get_contents('php://input'), true);
        if (!is_array($body)) {
            jsonResponse(['message' => 'Invalid JSON body'], 400);
        }

        $updates = [];
        $params = [':id' => $context['project_id']];
        if (array_key_exists('project_name', $body)) {
            $name = trim((string) $body['project_name']);
            if ($name === '') {
                jsonResponse(['message' => 'Project name cannot be empty'], 422);
            }
            $updates[] = 'name = :name';
            $params[':name'] = $name;
        }
        if (array_key_exists('vat_rate', $body)) {
            $vatRate = filter_var($body['vat_rate'], FILTER_VALIDATE_FLOAT);
            if ($vatRate === false || $vatRate < 0 || $vatRate > 100) {
                jsonResponse(['message' => 'VAT rate must be between 0 and 100'], 422);
            }
            $updates[] = 'vat_rate = :vat_rate';
            $params[':vat_rate'] = $vatRate;
        }
        if (array_key_exists('tax_inclusive', $body)) {
            $updates[] = 'tax_inclusive = :tax_inclusive';
            $params[':tax_inclusive'] = filter_var($body['tax_inclusive'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
        }
        if ($updates) {
            $statement = $pdo->prepare('UPDATE projects SET ' . implode(', ', $updates) . ' WHERE id = :id');
            $statement->execute($params);
        }

        if (array_key_exists('branch_settings', $body)) {
            if (!is_array($body['branch_settings'])) {
                jsonResponse(['message' => 'Branch settings must be an object'], 422);
            }
            $statement = $pdo->prepare('UPDATE branches SET settings_json = :settings WHERE id = :branch_id');
            $statement->execute([
                ':settings' => json_encode($body['branch_settings'], JSON_THROW_ON_ERROR),
                ':branch_id' => $context['branch_id'],
            ]);
        }
        jsonResponse(['status' => 'saved']);
    }

    jsonResponse(['message' => 'Method not allowed'], 405);
} catch (PDOException $error) {
    if ($error->getCode() === '23000') {
        jsonResponse(['message' => 'That project or station code already exists'], 409);
    }
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to save workspace'], 500);
} catch (Throwable $error) {
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to process workspace request'], 500);
}
