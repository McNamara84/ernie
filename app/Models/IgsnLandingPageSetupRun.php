<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * @property string $id
 * @property int|null $user_id
 * @property bool $publish
 * @property int|null $landing_page_template_id
 */
final class IgsnLandingPageSetupRun extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['id', 'user_id', 'publish', 'landing_page_template_id'];

    /** @return array<string, string> */
    protected function casts(): array
    {
        return ['user_id' => 'integer', 'publish' => 'boolean', 'landing_page_template_id' => 'integer'];
    }

    /** @return HasMany<IgsnLandingPageSetupItem, $this> */
    public function items(): HasMany
    {
        return $this->hasMany(IgsnLandingPageSetupItem::class, 'run_id');
    }

    public static function latestFor(User $user): ?string
    {
        return self::query()->where('user_id', $user->id)
            ->withExists(['items as active' => fn ($query) => $query->where('status', 'pending')])
            ->orderByDesc('active')->latest()->orderByDesc('id')->first()?->id;
    }
}
