<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property int $resource_id
 * @property string $identifier
 * @property string $status
 * @property string|null $error
 */
final class IgsnLandingPageSetupItem extends Model
{
    public $timestamps = false;

    protected $fillable = ['status', 'error'];
}
