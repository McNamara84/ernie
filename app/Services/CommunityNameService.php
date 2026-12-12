<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\Community;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Keeps imported names bound to one community when its display name changes. */
final class CommunityNameService
{
    public function find(string $name): ?Community
    {
        $name = trim($name);
        if ($name === '') {
            return null;
        }

        $key = self::key($name);
        $id = DB::table('community_name_aliases')->where('name_key', $key)->value('community_id');
        if ($id !== null) {
            return Community::query()->find((int) $id);
        }

        // Direct factory/model creation can predate the first resolver call.
        return Community::query()
            ->where('name', $name)
            ->orWhereRaw('LOWER(name) = ?', [$key])
            ->orderBy('id')
            ->first();
    }

    /**
     * @param  list<string>  $names
     * @return array<string, int>
     */
    public function idsForNames(array $names): array
    {
        $keysByName = [];
        foreach ($names as $name) {
            $name = trim($name);
            if ($name !== '') {
                $keysByName[$name] = self::key($name);
            }
        }
        if ($keysByName === []) {
            return [];
        }

        $idsByKey = DB::table('community_name_aliases')
            ->whereIn('name_key', array_values($keysByName))
            ->pluck('community_id', 'name_key')
            ->all();
        $unresolved = array_values(array_unique(array_filter(
            $keysByName,
            static fn (string $key): bool => ! isset($idsByKey[$key]),
        )));
        if ($unresolved !== []) {
            foreach (Community::query()->whereIn(DB::raw('LOWER(name)'), $unresolved)->orderBy('id')->get(['id', 'name']) as $community) {
                $idsByKey[self::key($community->name)] = $community->id;
            }
        }

        $idsByName = [];
        foreach ($keysByName as $name => $key) {
            if (isset($idsByKey[$key])) {
                $idsByName[$name] = (int) $idsByKey[$key];
            }
        }

        return $idsByName;
    }

    public function findOrCreate(string $name): Community
    {
        $name = trim($name);
        if ($name === '') {
            throw ValidationException::withMessages(['name' => 'The community name is required.']);
        }

        try {
            return DB::transaction(function () use ($name): Community {
                $community = $this->find($name);
                if ($community === null) {
                    $community = Community::query()->create(['name' => $name]);
                }

                $this->reserve($community, $name);

                return $community;
            });
        } catch (QueryException $exception) {
            if (! self::isUniqueViolation($exception)) {
                throw $exception;
            }

            return $this->find($name) ?? throw $exception;
        }
    }

    public function create(string $name): Community
    {
        $name = trim($name);

        try {
            return DB::transaction(function () use ($name): Community {
                if ($this->find($name) !== null) {
                    throw ValidationException::withMessages(['name' => 'This community name is already in use.']);
                }

                $community = Community::query()->create(['name' => $name]);
                $this->reserve($community, $name);

                return $community;
            });
        } catch (QueryException $exception) {
            if (! self::isUniqueViolation($exception)) {
                throw $exception;
            }

            throw ValidationException::withMessages(['name' => 'This community name is already in use.']);
        }
    }

    public function rename(Community $community, string $name): Community
    {
        $name = trim($name);

        try {
            return DB::transaction(function () use ($community, $name): Community {
                $locked = Community::query()->lockForUpdate()->findOrFail($community->id);
                $other = $this->find($name);
                if ($other !== null && $other->id !== $locked->id) {
                    throw ValidationException::withMessages(['name' => 'This community name is already in use.']);
                }

                $this->reserve($locked, $locked->name);
                $this->reserve($locked, $name);

                if ($locked->name !== $name) {
                    $locked->update(['name' => $name]);
                }

                return $locked;
            });
        } catch (QueryException $exception) {
            if (! self::isUniqueViolation($exception)) {
                throw $exception;
            }

            throw ValidationException::withMessages(['name' => 'This community name is already in use.']);
        }
    }

    public function matches(?Community $community, string $name): bool
    {
        return $community !== null && $this->find($name)?->id === $community->id;
    }

    private function reserve(Community $community, string $name): void
    {
        $key = self::key($name);
        $owner = DB::table('community_name_aliases')->where('name_key', $key)->value('community_id');
        if ($owner !== null) {
            if ((int) $owner !== $community->id) {
                throw ValidationException::withMessages(['name' => 'This community name is already in use.']);
            }

            return;
        }

        DB::table('community_name_aliases')->insert([
            'community_id' => $community->id,
            'name' => $name,
            'name_key' => $key,
        ]);
    }

    private static function key(string $name): string
    {
        return mb_strtolower(trim($name), 'UTF-8');
    }

    private static function isUniqueViolation(QueryException $exception): bool
    {
        return in_array((string) $exception->getCode(), ['23000', '23505', '19'], true);
    }
}
